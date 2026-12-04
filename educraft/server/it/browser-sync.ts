/**
 * Browser sync rig (edumise#11): real WASM clients in headless Chromium against a real dedicated
 * server. Answers "does a browser client stay connected, and at what CPU slowdown does it drop?".
 * Run through ./browser-sync.sh, which starts the server and bundles this file.
 *
 * This process plays three production roles:
 *  - the static web host of openttd.html (WEB_DIR),
 *  - the gateway's WebSocket -> TCP proxy, without tickets (every socket gets its own 127.77.0.x
 *    source address, like proxy.ts),
 *  - the bridge's side of the admin port: `setting network.pause_on_join 1`, GameScript
 *    hello/adopt/session{run:true} + pings (the GameScript keeps the world paused without them),
 *    and `save current` every SAVE_EVERY seconds.
 * Clients stay spectators: nobody sends edu_admit. A spectator runs the same simulation.
 *
 * The page is driven over CDP Runtime/Emulation only. Never attach the Debugger domain or DevTools:
 * that tiers the WASM code down and the client then drops for reasons a pupil never sees.
 */
import http from 'node:http';
import net from 'node:net';
import { readFile, appendFile } from 'node:fs/promises';
import { readFileSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { WebSocketServer } from 'ws';
import { chromium, type Browser, type CDPSession, type Page } from 'playwright';
import { AdminClient } from '../gateway/src/admin';

const env = (k: string, d: string) => process.env[k] ?? d;
const WEB_DIR = env('WEB_DIR', '');
const PORT = Number(env('RIG_PORT', '8377'));
const GAME_PORT = Number(env('GAME_PORT', '3979'));
const ADMIN_PORT = Number(env('ADMIN_PORT', '3977'));
const CLIENTS = Number(env('CLIENTS', '2'));
/** "<cpu throttle>:<seconds>,..." walked in order, e.g. 1:600,2:300,4:300,6:300. */
const HIDE_S = Number(env('HIDE_S', '20')); // phase rate 0: seconds the tab stays hidden
const PHASES = env('PHASES', '1:600').split(',').map((p) => p.split(':').map(Number) as [number, number]);
/** Clients 0..CONTROL-1 are never throttled: they tell a slow client from a server-side stall. */
const CONTROL = Number(env('CONTROL', '0'));
const SAVE_EVERY = Number(env('SAVE_EVERY', '300'));
const SAMPLE_S = 5;
/** Seconds of CDP sampling profile of the first client before the phases; needs a --profiling-funcs client build. */
const PROFILE_S = Number(env('PROFILE_S', '0'));
const PROFILE_DELAY_S = Number(env('PROFILE_DELAY_S', '0'));
const LOG = env('RIG_LOG', 'browser-sync.jsonl');
const SERVER_LOG = env('SERVER_LOG', '');
const GAME_KEY = 'c000000000001';
const MIME: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm' };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const secs = () => Math.round((Date.now() - t0) / 100) / 10;
function log(ev: string, data: object = {}): void {
  const line = JSON.stringify({ t: secs(), ev, ...data });
  console.log(line);
  void appendFile(LOG, line + '\n');
}

/** Runs in the page before the game: how busy the main thread is and how the socket fares. */
function probe(): void {
  const s = ((window as any).__rig = { busy: 0, calls: 0, maxCall: 0, msgs: 0, lastMsg: 0, maxGap: 0, closed: null as object | null });
  const timed = (cb: Function) => (...a: unknown[]) => {
    const start = performance.now();
    try {
      return cb(...a);
    } finally {
      const d = performance.now() - start;
      s.busy += d;
      s.calls++;
      if (d > s.maxCall) s.maxCall = d;
    }
  };
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => raf(timed(cb) as FrameRequestCallback);
  const WS = window.WebSocket;
  window.WebSocket = class extends WS {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, protocols);
      this.addEventListener('message', () => {
        const now = performance.now();
        if (s.lastMsg) s.maxGap = Math.max(s.maxGap, now - s.lastMsg);
        s.lastMsg = now;
        s.msgs++;
      });
      this.addEventListener('close', (e) => (s.closed = { code: e.code, clean: e.wasClean }));
    }
  };
}
/** Reads and resets the probe; maxGap also covers a gap that is still open. */
function readProbe(): object {
  const s = (window as any).__rig;
  const now = performance.now();
  const out = { ...s, maxGap: Math.max(s.maxGap, s.lastMsg ? now - s.lastMsg : 0) };
  s.busy = s.calls = s.maxCall = s.maxGap = s.msgs = 0;
  return out;
}

interface Client {
  name: string;
  browser: Browser;
  page: Page;
  cdp: CDPSession;
  id?: number; // server client id
  gone?: { t: number; phase: number; why: string };
  busyMs: number[]; // per phase: main-thread ms per 27 ms tick slot, one value per sample
}

/** Sampling profiler only (Profiler domain); prints self time per function, per 27 ms tick slot. */
async function profile(cdp: CDPSession): Promise<void> {
  await sleep(PROFILE_DELAY_S * 1000);
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 250 });
  await cdp.send('Profiler.start');
  await sleep(PROFILE_S * 1000);
  const { profile: p } = await cdp.send('Profiler.stop');
  await cdp.send('Profiler.disable');
  writeFileSync(LOG.replace(/[^/]*$/, 'client.cpuprofile'), JSON.stringify(p));
  const self = new Map<number, number>();
  p.samples?.forEach((id, i) => self.set(id, (self.get(id) ?? 0) + (p.timeDeltas?.[i] ?? 0)));
  const byName = new Map<string, number>();
  for (const n of p.nodes) byName.set(n.callFrame.functionName || '(anonymous)', (byName.get(n.callFrame.functionName || '(anonymous)') ?? 0) + (self.get(n.id) ?? 0));
  const perTick = (us: number) => Math.round((us / 1000 / (PROFILE_S * 1000)) * 27 * 100) / 100;
  const top = [...byName].sort((a, b) => b[1] - a[1]).slice(0, 60);
  console.log(`profile, self ms per tick slot (${PROFILE_S} s):\n` + top.map(([n, us]) => `${String(perTick(us)).padStart(7)}  ${n.slice(0, 150)}`).join('\n'));
}

async function main(): Promise<void> {
  if (!WEB_DIR) throw new Error('WEB_DIR is not set');

  // Static host + WebSocket -> TCP proxy on one port.
  const server = http.createServer((req, res) => {
    const file = join(WEB_DIR, (req.url ?? '/').split('?')[0].replace(/\.\./g, ''));
    readFile(file).then(
      (b) => res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' }).end(b),
      () => res.writeHead(404).end(),
    );
  });
  let sockets = 0;
  new WebSocketServer({ server, handleProtocols: (p) => (p.has('binary') ? 'binary' : false) }).on('connection', (ws) => {
    const ip = `127.77.0.${(sockets++ % 254) + 1}`;
    const tcp = net.connect({ host: '127.0.0.1', port: GAME_PORT, localAddress: ip });
    tcp.on('data', (d) => ws.send(d));
    ws.on('message', (d) => tcp.write(d as Buffer));
    tcp.on('close', () => ws.close());
    tcp.on('error', () => ws.close());
    ws.on('close', (code) => {
      log('ws-closed', { ip, code });
      tcp.destroy();
    });
  });
  await new Promise<void>((r) => server.listen(PORT, '127.0.0.1', r));

  // The bridge's side of the admin port.
  const names = new Map<number, string>();
  const clients: Client[] = [];
  let phase = 0;
  const gsWaiters: ((m: any) => void)[] = [];
  const admin = new AdminClient(Buffer.from(env('OPENTTD_ADMIN_SECRET', ''), 'hex'), {
    gs: (json) => gsWaiters.splice(0).forEach((w) => w(JSON.parse(json))),
    clientInfo: (id, host) => {
      const c = clients.find((x) => x.id === undefined && `127.77.0.${clients.indexOf(x) + 1}` === host);
      if (c) c.id = id;
      names.set(id, c?.name ?? host);
      log('server-client', { id, host, name: c?.name });
    },
    clientUpdate: () => undefined,
    clientQuit: (id) => {
      const c = clients.find((x) => x.id === id);
      if (c && !c.gone) c.gone = { t: secs(), phase, why: 'server reports quit' };
      log('server-quit', { id, name: names.get(id) });
    },
    companyNew: () => undefined,
    companyInfo: () => undefined,
    companyRemove: () => undefined,
    closed: (e) => log('admin-closed', { err: String(e) }),
  });
  const welcome = await admin.connect('127.0.0.1', ADMIN_PORT);
  log('admin', { revision: welcome.revision, map: `${welcome.mapX}x${welcome.mapY}` });
  const gs = (msg: object) =>
    new Promise<any>((resolve) => {
      gsWaiters.push(resolve);
      admin.gs(msg);
    });
  await admin.rcon('setting network.pause_on_join 1');
  await gs({ t: 'hello', v: 1 });
  await gs({ t: 'adopt', game: GAME_KEY });
  admin.gs({ t: 'session', run: true, sid: 'rig', months: 100000 });
  const ping = setInterval(() => admin.gs({ t: 'ping' }), 10_000);
  const save = SAVE_EVERY > 0 ? setInterval(() => void admin.rcon('save current').then((l) => log('save', { l })), SAVE_EVERY * 1000) : undefined;

  // Browser clients, one browser process each, joined one after another like pupils arriving.
  for (let i = 0; i < CLIENTS; i++) {
    const name = `rig${i + 1}`;
    const browser = await chromium.launch({ args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    await page.addInitScript(probe);
    // Phase rate 0 = hidden tab, modelled on what Chrome does to one: no requestAnimationFrame,
    // setTimeout at most once a second, document.hidden and a visibilitychange event. (A real hidden
    // tab cannot be had here: Playwright keeps every page visible.)
    await page.addInitScript(() => {
      const w = window as any;
      const raf = window.requestAnimationFrame.bind(window);
      const st = window.setTimeout.bind(window);
      const held: FrameRequestCallback[] = [];
      let lastFire = 0;
      Object.defineProperty(document, 'hidden', { get: () => !!w.__rigHidden });
      Object.defineProperty(document, 'visibilityState', { get: () => (w.__rigHidden ? 'hidden' : 'visible') });
      w.__rigHide = (h: boolean) => {
        w.__rigHidden = h;
        document.dispatchEvent(new Event('visibilitychange'));
        if (!h) held.splice(0).forEach((cb) => raf(cb));
      };
      window.requestAnimationFrame = (cb) => (w.__rigHidden ? (held.push(cb), 0) : raf(cb));
      (window as any).setTimeout = (cb: any, ms = 0, ...a: any[]) => {
        if (!w.__rigHidden) return st(cb, ms, ...a);
        const due = Math.max(Date.now() + ms, lastFire + 1000);
        lastFire = due;
        return st(cb, due - Date.now(), ...a);
      };
    });
    page.on('console', (m) => /error|desync|abort/i.test(m.text()) && log('console', { name, text: m.text().slice(0, 300) }));
    page.on('crash', () => log('page-crash', { name }));
    const c: Client = { name, browser, page, cdp: await page.context().newCDPSession(page), busyMs: [] };
    clients.push(c);
    const ws = encodeURIComponent(`ws://127.0.0.1:${PORT}/g/${GAME_KEY}?t=x`);
    await page.goto(`http://127.0.0.1:${PORT}/openttd.html#w=${ws}&n=${name}`);
    const joinStart = Date.now();
    for (;;) {
      const st = (await admin.rcon('status')).find((l) => l.includes(`'${name}'`)) ?? '';
      if (st.includes("status: 'active'")) break;
      if (Date.now() - joinStart > 180_000) throw new Error(`${name} did not join in 180 s: ${st}`);
      await sleep(1000);
    }
    log('joined', { name, id: c.id, joinS: (Date.now() - joinStart) / 1000 });
  }
  await sleep(10_000); // pause_on_join lifts, catch-up settles
  for (const c of clients) await c.page.evaluate(readProbe).catch(() => undefined);

  if (PROFILE_S > 0) await profile(clients[0].cdp);

  const rows: object[] = [];
  for (const [rate, seconds] of PHASES) {
    for (const [i, c] of clients.entries()) {
      if (i >= CONTROL && !c.gone) await c.cdp.send('Emulation.setCPUThrottlingRate', { rate: rate || 1 }).catch(() => undefined);
      if (rate === 0 && i >= CONTROL && !c.gone) {
        await c.page.evaluate(() => (window as any).__rigHide(true));
        setTimeout(() => void c.page.evaluate(() => (window as any).__rigHide(false)).catch(() => undefined), HIDE_S * 1000);
      }
      c.busyMs = [];
    }
    log('phase', { rate, seconds, gameDate: await admin.rcon('getdate') });
    const lag = new Map<string, number[]>();
    const end = Date.now() + seconds * 1000;
    let last = Date.now();
    while (Date.now() < end) {
      await sleep(SAMPLE_S * 1000);
      const dt = Date.now() - last;
      last = Date.now();
      const status = await admin.rcon('status');
      const sample: Record<string, object> = {};
      for (const c of clients) {
        if (c.gone) continue;
        const line = status.find((l) => l.includes(`'${c.name}'`));
        const frameLag = line ? Number(/frame-lag: (\d+)/.exec(line)?.[1]) : NaN;
        // A starved main thread cannot answer; that is a data point, not a rig failure.
        const p: any = await Promise.race([c.page.evaluate(readProbe), sleep(3000).then(() => null)]).catch(() => null);
        const tickMs = p ? (p.busy / dt) * 27 : NaN;
        if (p) c.busyMs.push(tickMs);
        if (!line || p?.closed) c.gone = { t: secs(), phase: rate, why: p?.closed ? `browser socket closed ${JSON.stringify(p.closed)}` : 'not in server status' };
        if (line) lag.set(c.name, [...(lag.get(c.name) ?? []), frameLag]);
        sample[c.name] = { frameLag, tickMs: Math.round(tickMs * 10) / 10, maxCallMs: p && Math.round(p.maxCall), maxGapMs: p && Math.round(p.maxGap), gone: c.gone?.why };
      }
      log('sample', sample);
    }
    for (const [i, c] of clients.entries()) {
      const l = lag.get(c.name) ?? [];
      const b = [...c.busyMs].sort((x, y) => x - y);
      rows.push({
        client: c.name,
        throttle: i >= CONTROL ? rate : 1,
        seconds,
        dropped: c.gone && c.gone.phase === rate ? `at ${c.gone.t} s: ${c.gone.why}` : c.gone ? 'earlier' : 'no',
        'tick ms (median)': b.length ? Math.round(b[b.length >> 1] * 10) / 10 : '-',
        'max frame-lag': l.length ? Math.max(...l) : '-',
      });
    }
  }

  clearInterval(ping);
  clearInterval(save);
  log('end', { gameDate: await admin.rcon('getdate') });
  // Everything the server says from here on is the rig closing its own browsers.
  const serverLog = SERVER_LOG ? readFileSync(SERVER_LOG, 'utf8').split('\n') : [];
  for (const c of clients) await c.browser.close().catch(() => undefined);
  await sleep(1500); // let the server log the quits
  admin.close();
  server.close();

  // The server's own words about every client that left, and any desync.
  const notable = serverLog.filter((l) => /desync|dropped|closed connection|connection lost|error|kick|timeout|took longer/i.test(l));
  const desyncs = serverLog.filter((l) => /desync/i.test(l) && !/^\S*sync:/.test(l)).length;
  const drops = clients.filter((c) => c.gone).length;
  console.table(rows);
  console.log('server log, notable lines:\n' + (notable.join('\n') || '(none)'));
  log('result', { revision: welcome.revision, clients: CLIENTS, drops, desyncs, rows });
  // Dropping under a throttle is a measurement; only an unthrottled run has to stay clean.
  const mustPass = PHASES.every(([rate]) => rate === 1);
  if (mustPass && (drops > 0 || desyncs > 0)) {
    console.log(`FAIL: ${drops} drop(s), ${desyncs} desync(s) without throttling`);
    process.exit(1);
  }
  console.log(mustPass ? 'SYNC OK' : 'LADDER DONE');
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
