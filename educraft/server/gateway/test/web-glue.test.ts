/**
 * The browser side of §6.4: educraft/brana.js (gate) and os/emscripten/pre.js (WASM URL),
 * run in a vm with just enough DOM stubbed.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ROOT = join(__dirname, '../../../..');
const WSS = 'wss://ottd-server.edumise.educraft.cz/g/c3f0c9a1b2c4d?t=abc.def';

const jwt = (claims: object) => `h.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600, ...claims })).toString('base64url')}.s`;

describe('pre.js', () => {
  function load(hash: string) {
    const listeners: ((e: any) => void)[] = [];
    const parent = {};
    const ctx: any = {
      location: { hash, protocol: 'https:', origin: 'https://ottd.edumise.educraft.cz' },
      window: { parent, addEventListener: (_: string, f: any) => listeners.push(f) },
      Module: { arguments: [], preRun: { push() {} } },
    };
    vm.runInNewContext(readFileSync(join(ROOT, 'os/emscripten/pre.js'), 'utf8'), ctx);
    return { ctx, parent, send: (e: any) => listeners.forEach((f) => f(e)) };
  }

  it('without #w keeps single-player and today\'s WebSocket rules', () => {
    const { ctx } = load('');
    expect(ctx.Module.arguments).toEqual(['-mnull', '-snull', '-vsdl']);
    expect(ctx.Module.websocket.url('content.openttd.org', 3978, 'tcp')).toBe('wss://bananas-server.openttd.org/');
    expect(ctx.Module.websocket.url('doprava', 3979, 'tcp')).toBe('wss://');
  });

  it('joins doprava as spectator and always uses the newest ticket from the parent', () => {
    const { ctx, parent, send } = load('#w=' + encodeURIComponent(WSS));
    expect(ctx.Module.arguments.slice(-2)).toEqual(['-n', 'doprava:3979#255']);
    expect(ctx.Module.websocket.url('doprava', 3979, 'tcp')).toBe(WSS);
    const next = WSS.replace('abc.def', 'new.one');
    send({ origin: 'https://evil.example', source: parent, data: { t: 'edumise-ticket', url: next } });
    send({ origin: 'https://ottd.edumise.educraft.cz', source: {}, data: { t: 'edumise-ticket', url: next } });
    send({ origin: 'https://ottd.edumise.educraft.cz', source: parent, data: { t: 'edumise-ticket', url: 'wss://evil.example/g/c3f0c9a1b2c4d?t=x' } });
    expect(ctx.Module.websocket.url('doprava', 3979, 'tcp')).toBe(WSS);
    send({ origin: 'https://ottd.edumise.educraft.cz', source: parent, data: { t: 'edumise-ticket', url: next } });
    expect(ctx.Module.websocket.url('doprava', 3979, 'tcp')).toBe(next);
  });

  it('accepts the direct per-class host but no other subdomain', () => {
    const direct = WSS.replace('wss://', 'wss://c3f0c9a1b2c4d.');
    expect(load('#w=' + encodeURIComponent(direct)).ctx.Module.websocket.url('doprava', 3979, 'tcp')).toBe(direct);
    for (const bad of ['wss://evil.ottd-server.edumise.educraft.cz', 'wss://c3f0c9a1b2c4d.ottd-server.edumise.educraft.cz.evil.example'])
      expect(load('#w=' + encodeURIComponent(WSS.replace('wss://ottd-server.edumise.educraft.cz', bad))).ctx.Module.websocket.url('doprava', 3979, 'tcp')).toBe('wss://');
  });

  it('passes #n (or "Hráč") as EDU_CLIENT_NAME in preRun so the join never has an empty name', () => {
    const run = (hash: string) => {
      const pre: (() => void)[] = [];
      const ctx: any = {
        location: { hash, protocol: 'https:', origin: 'https://ottd.edumise.educraft.cz' },
        window: { parent: {}, addEventListener() {} },
        Module: { arguments: [], preRun: pre },
        ENV: {},
      };
      vm.runInNewContext(readFileSync(join(ROOT, 'os/emscripten/pre.js'), 'utf8'), ctx);
      pre.forEach((f) => { try { f(); } catch { /* FS stubs missing */ } });
      return ctx.ENV.EDU_CLIENT_NAME;
    };
    expect(run('#w=' + encodeURIComponent(WSS) + '&n=' + encodeURIComponent('Tomáš N.'))).toBe('Tomáš N.');
    expect(run('#w=' + encodeURIComponent(WSS))).toBe('Hráč');
    expect(run('#w=' + encodeURIComponent(WSS) + '&n=%E0')).toBe('Hráč');
    expect(run('')).toBeUndefined();
  });

  it('with #p=1 bridges the in-game wallet window to the parent and back', () => {
    const posted: any[] = [];
    const calls: any[] = [];
    const { ctx, parent, send } = load('#w=' + encodeURIComponent(WSS) + '&n=x&p=1');
    (parent as any).postMessage = (m: any, o: string) => posted.push([m, o]);
    ctx.Module.cwrap = (name: string) => (...a: any[]) => calls.push([name, ...a]);
    ctx.Module.eduWallet(0);
    ctx.Module.eduWallet(25);
    expect(posted).toEqual([
      [{ t: 'edumise-wallet-get' }, 'https://ottd.edumise.educraft.cz'],
      [{ t: 'edumise-deposit', amountTenths: 25 }, 'https://ottd.edumise.educraft.cz'],
    ]);
    const reply = { t: 'edumise-wallet', walletTenths: 98, hasCompany: true, deposit: true, message: 'ok' };
    send({ origin: 'https://evil.example', source: parent, data: reply });
    send({ origin: 'https://ottd.edumise.educraft.cz', source: {}, data: reply });
    send({ origin: 'https://ottd.edumise.educraft.cz', source: parent, data: { ...reply, walletTenths: '98' } });
    expect(calls).toEqual([]);
    send({ origin: 'https://ottd.edumise.educraft.cz', source: parent, data: reply });
    send({ origin: 'https://ottd.edumise.educraft.cz', source: parent, data: { t: 'edumise-wallet', walletTenths: -7, hasCompany: false, message: 'x'.repeat(400) } });
    expect(calls).toEqual([['em_openttd_edu_wallet', 98, 3, 'ok'], ['em_openttd_edu_wallet', -1, 0, 'x'.repeat(300)]]);
  });

  it('offers no wallet without #p=1 or outside a class game', () => {
    expect(load('#w=' + encodeURIComponent(WSS)).ctx.Module.eduWallet).toBeUndefined();
    expect(load('#p=1').ctx.Module.eduWallet).toBeUndefined();
  });

  it('ignores a #w pointing anywhere else', () => {
    const { ctx } = load('#w=' + encodeURIComponent('wss://evil.example/g/c3f0c9a1b2c4d?t=x'));
    expect(ctx.Module.arguments).not.toContain('-n');
  });
});

describe('brana.js', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function el() {
    return {
      textContent: '', hidden: true, href: '', src: '', children: [] as any[],
      appendChild(c: any) { this.children.push(c); },
      replaceChildren(...c: any[]) { this.children = c; },
      remove() {},
      contentWindow: { postMessage: vi.fn() },
    };
  }

  function load(idToken: string, routes: Record<string, (body: any) => { status: number; body: any }>, hash = '',
    randomUUID = () => 'aaaaaaaa-2c4d-4e5f-8a9b-0c1d2e3f4a5b', cookie = '') {
    const els: Record<string, any> = { titulek: el(), zprava: el(), chyba: el(), odkaz: el(), tridy: el(), hra: el() };
    const calls: { url: string; init: any }[] = [];
    const tickets: any[] = [];
    const listeners: ((e: any) => void)[] = [];
    const ctx: any = {
      window: { addEventListener: (_: string, f: any) => listeners.push(f) },
      location: { origin: 'https://ottd.edumise.educraft.cz', hash },
      document: {
        cookie,
        getElementById: (id: string) => els[id],
        body: { classList: { add: vi.fn(), remove: vi.fn() } },
        createElement: () => ({ ...el(), listeners: [] as any[], addEventListener(_: string, f: any) { this.listeners.push(f); } }),
      },
      fetch: async (url: string, init: any) => {
        calls.push({ url, init });
        if (url.endsWith('/auth/refresh')) return { ok: true, status: 200, json: async () => ({ idToken }) };
        const key = `${init.method} ${url.replace('https://api.educraft.cz/wallet', '')}`;
        const r = routes[key]?.(init.body && JSON.parse(init.body)) ?? { status: 404, body: { error: 'not_found' } };
        tickets.push(...(key.endsWith('/game-ticket') ? [JSON.parse(init.body)] : []));
        return { ok: r.status === 200, status: r.status, json: async () => r.body };
      },
      atob: (s: string) => Buffer.from(s, 'base64').toString('binary'),
      escape, setInterval, clearInterval, setTimeout, encodeURIComponent,
      crypto: { randomUUID }, decodeURIComponent, JSON, Object, Date, Error,
    };
    vm.runInNewContext(readFileSync(join(ROOT, 'educraft/brana.js'), 'utf8'), ctx);
    /** A message from the game frame (or, with `source`, from somewhere else). */
    const fromGame = async (data: any, source = els.hra.contentWindow, origin = 'https://ottd.edumise.educraft.cz') => {
      listeners.forEach((f) => f({ origin, source, data }));
      await vi.advanceTimersByTimeAsync(0);
    };
    return { els, calls, tickets, fromGame, ctx };
  }

  const S1 = '3f0c9a1b-2c4d-4e5f-8a9b-0c1d2e3f4a5b';
  const S2 = '4f0c9a1b-2c4d-4e5f-8a9b-0c1d2e3f4a5b';
  const K1 = '11111111-2c4d-4e5f-8a9b-0c1d2e3f4a5b';
  const K2 = '22222222-2c4d-4e5f-8a9b-0c1d2e3f4a5b';
  const P1 = '33333333-2c4d-4e5f-8a9b-0c1d2e3f4a5b';
  const ok = { status: 200, body: { data: { url: WSS, expiresAt: 'x' } } };
  const labels = (els: any) => els.tridy.children.map((b: any) => b.textContent);
  const click = async (els: any, text: string) => {
    els.tridy.children.find((b: any) => b.textContent === text).listeners[0]();
    await vi.advanceTimersByTimeAsync(0);
  };

  it('pupil: only the own class runs → joins at once, then a fresh ticket by postMessage every 90 s', async () => {
    let n = 0;
    const { els, calls, tickets } = load(jwt({ 'custom:student_id': 's-1' }), {
      'GET /me/sessions': () => ({ status: 200, body: { data: { sessions: [{ classId: K1, className: '6.I', session: 'running', own: true }] } } }),
      'POST /me/game-ticket': () => ({ status: 200, body: { data: { url: WSS.replace('abc', `t${n++}`), expiresAt: 'x', playerName: n > 1 ? 'Jiný' : 'Tomáš N.' } } }),
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(els.hra.src).toBe('openttd.html#w=' + encodeURIComponent(WSS.replace('abc', 't0')) + '&n=' + encodeURIComponent('Tomáš N.'));
    expect(calls.find((c) => c.url.endsWith('/me/game-ticket'))!.init.headers.Authorization).toMatch(/^Bearer h\./);
    await vi.advanceTimersByTimeAsync(90_000);
    expect(els.hra.contentWindow.postMessage).toHaveBeenCalledWith({ t: 'edumise-ticket', url: WSS.replace('abc', 't1') }, 'https://ottd.edumise.educraft.cz');
    expect(tickets).toEqual([{ classId: K1 }, { classId: K1 }]); // the same body every refresh
  });

  it('ticket refresh stops after 409/403/404 and skips a hidden tab', async () => {
    let status = 200;
    const { els, tickets, ctx } = load(jwt({ 'cognito:groups': ['TEACHER'] }), {
      [`POST /classes/${K1}/game-ticket`]: () => (status === 200 ? ok : { status, body: { error: 'no_session' } }),
    }, `#s=${S1}&c=${K1}`);
    await vi.advanceTimersByTimeAsync(0);
    expect(tickets).toHaveLength(1);
    ctx.document.hidden = true;
    await vi.advanceTimersByTimeAsync(180_000);
    expect(tickets).toHaveLength(1); // hidden: no request
    ctx.document.hidden = false;
    status = 409;
    await vi.advanceTimersByTimeAsync(90_000);
    expect(tickets).toHaveLength(2);
    expect(els.titulek.textContent).toBe('Hodina skončila.');
    expect(ctx.document.body.classList.remove).not.toHaveBeenCalled(); // only a pupil goes back to the gate
    await vi.advanceTimersByTimeAsync(900_000);
    expect(tickets).toHaveLength(2); // stopped for good
  });

  it('pupil: several classes run → "Hrát" for the own one, "Dívat se" for the others', async () => {
    const { els, tickets } = load(jwt({ 'custom:student_id': 's-1' }), {
      'GET /me/sessions': () => ({ status: 200, body: { data: { sessions: [
        { classId: K1, className: '6.I', session: 'running', own: true },
        { classId: K2, className: '7.C', session: 'limit', own: false },
      ] } } }),
      'POST /me/game-ticket': () => ok,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(els.hra.src).toBe('');
    expect(labels(els)).toEqual(['Hrát – 6.I', 'Dívat se – 7.C']);
    await click(els, 'Dívat se – 7.C');
    expect(tickets).toEqual([{ classId: K2 }]);
    expect(els.hra.src).toBe('openttd.html#w=' + encodeURIComponent(WSS) + '&n=' + encodeURIComponent('Hráč'));
  });

  it('pupil without a running session sees the Czech notice', async () => {
    const { els } = load(jwt({ 'custom:student_id': 's-1' }), {
      'GET /me/sessions': () => ({ status: 200, body: { data: { sessions: [] } } }),
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(els.titulek.textContent).toBe('Hodina Dopravy teď neběží.');
    expect(els.hra.src).toBe('');
  });

  it('pupil deep link #c joins that class; a non-UUID is ignored', async () => {
    const a = load(jwt({ 'custom:student_id': 's-1' }), { 'POST /me/game-ticket': () => ok }, `#c=${K2}`);
    await vi.advanceTimersByTimeAsync(0);
    expect(a.tickets).toEqual([{ classId: K2 }]);
    const b = load(jwt({ 'custom:student_id': 's-1' }), { 'GET /me/sessions': () => ({ status: 200, body: { data: { sessions: [] } } }) }, '#c=../x');
    await vi.advanceTimersByTimeAsync(0);
    expect(b.tickets).toEqual([]);
  });

  it('a malformed deep link (#c=%E0) is ignored and the class list still loads', async () => {
    const { els, tickets } = load(jwt({ 'custom:student_id': 's-1' }), {
      'GET /me/sessions': () => ({ status: 200, body: { data: { sessions: [] } } }),
    }, '#c=%E0');
    await vi.advanceTimersByTimeAsync(0);
    expect(tickets).toEqual([]);
    expect(els.titulek.textContent).toBe('Hodina Dopravy teď neběží.');
  });

  const cls = (o: any) => ({ pupils: 3, gameKey: 'g', session: 'stopped', canManage: false, canMayor: false, ...o });

  it('teacher with one school (from identity, even when the claim is an IČO): straight to its enrolled classes by session and role', async () => {
    const { els, calls, tickets } = load(jwt({ 'cognito:groups': ['TEACHER'], 'schools:12345678': 'TEACHER' }), {
      'GET /my-schools': () => ({ status: 200, body: { data: { schools: [{ schoolId: S1, role: 'TEACHER', name: 'ZŠ Demo' }] } } }),
      [`GET /classes?schoolId=${S1}`]: () => ({ status: 200, body: { data: { classes: [
        cls({ classId: K1, className: '6.I', session: 'running', canMayor: true }),
        cls({ classId: K2, className: '7.C', session: 'limit' }),
        cls({ classId: P1, className: '8.B' }),
        cls({ classId: S2, className: '9.A', gameKey: null }),
      ] } } }),
      [`POST /classes/${K1}/game-ticket`]: (body) => (body.schoolId === S1 ? ok : { status: 403, body: {} }),
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.filter((c) => c.url.includes('/sessions'))).toHaveLength(0);
    expect(els.titulek.textContent).toBe('ZŠ Demo');
    expect(labels(els)).toEqual(['Hrát samostatně', 'Vstoupit jako starosta – 6.I', 'Sledovat – 7.C', '8.B – hra neběží']);
    await click(els, 'Vstoupit jako starosta – 6.I');
    expect(tickets).toEqual([{ schoolId: S1 }]);
    expect(els.hra.src).toBe('openttd.html#w=' + encodeURIComponent(WSS) + '&n=' + encodeURIComponent('Starosta'));
  });

  it('teacher without schools keeps single-player with a notice', async () => {
    const { els } = load(jwt({ 'cognito:groups': ['TEACHER'] }), {
      'GET /my-schools': () => ({ status: 200, body: { data: { schools: [] } } }),
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(labels(els)).toEqual(['Hrát samostatně', 'Nejste učitelem žádné školy v Dopravě.']);
  });

  it('manager starts a stopped class, waits for running, then enters as mayor', async () => {
    let state = 'starting';
    const starts: any[] = [];
    const { els, tickets } = load(jwt({ 'cognito:groups': ['TEACHER'] }), {
      'GET /my-schools': () => ({ status: 200, body: { data: { schools: [{ schoolId: S1, role: 'ADMIN', name: null }] } } }),
      [`GET /classes?schoolId=${S1}`]: () => ({ status: 200, body: { data: { classes: [cls({ classId: K1, className: '6.I', canManage: true, canMayor: true })] } } }),
      [`POST /classes/${K1}/session`]: (body) => { starts.push(body); return { status: 200, body: { data: { session: 'starting', sessionId: 'x' } } }; },
      [`GET /classes/${K1}?schoolId=${S1}`]: () => ({ status: 200, body: { data: { session: state } } }),
      [`POST /classes/${K1}/game-ticket`]: () => ok,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(els.titulek.textContent).toBe('Škola 3f0c9a1b');
    await click(els, 'Spustit hru – 6.I');
    expect(labels(els)).toEqual(['45 minut', '1,5 hodiny', '2 hodiny', '3 hodiny', '4 hodiny', 'Zpět']);
    await click(els, '45 minut');
    expect(starts).toEqual([{ schoolId: S1, requestId: 'aaaaaaaa-2c4d-4e5f-8a9b-0c1d2e3f4a5b', action: 'start', minutes: 45 }]);
    expect(els.titulek.textContent).toBe('Spouštím server třídy…');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(tickets).toEqual([]);
    state = 'running';
    await vi.advanceTimersByTimeAsync(5_000);
    expect(tickets).toEqual([{ schoolId: S1 }]);
    expect(els.hra.src).toBe('openttd.html#w=' + encodeURIComponent(WSS) + '&n=' + encodeURIComponent('Starosta'));
  });

  it('manager ends a running class after a confirmation; starting/stopping classes show their state', async () => {
    const stops: any[] = [];
    const { els } = load(jwt({ 'cognito:groups': ['TEACHER'] }), {
      'GET /my-schools': () => ({ status: 200, body: { data: { schools: [{ schoolId: S1, role: 'ADMIN', name: 'ZŠ Demo' }] } } }),
      [`GET /classes?schoolId=${S1}`]: () => ({ status: 200, body: { data: { classes: [
        cls({ classId: K1, className: '6.I', session: 'running', canManage: true, canMayor: true }),
        cls({ classId: K2, className: '7.C', session: 'stopping', canManage: true }),
      ] } } }),
      [`POST /classes/${K1}/session`]: (body) => { stops.push(body); return { status: 200, body: { data: { session: 'stopping' } } }; },
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(labels(els)).toEqual(['Hrát samostatně', 'Vstoupit jako starosta – 6.I', 'Prodloužit na 2 hodiny – 6.I', 'Ukončit hru – 6.I', 'Týmy – 6.I', '7.C – hra se ukončuje']);
    await click(els, 'Ukončit hru – 6.I');
    expect(stops).toEqual([]);
    await click(els, 'Ano, ukončit hru');
    expect(stops).toEqual([{ schoolId: S1, requestId: 'aaaaaaaa-2c4d-4e5f-8a9b-0c1d2e3f4a5b', action: 'stop' }]);
    expect(els.titulek.textContent).toBe('Hra se ukončuje.');
  });

  it('manager sees a countdown to stopDeadline, extends to 2 hours, and resumes a class at the limit', async () => {
    const posts: any[] = [];
    const skew = 600_000; // the wallet clock is 10 min ahead of this PC; the countdown follows the wallet
    let deadline = new Date(Date.now() + skew + 3_725_000).toISOString(); // 1:02:05
    let answer: { status: number; body: any } = { status: 200, body: { data: {} } };
    const { els } = load(jwt({ 'cognito:groups': ['TEACHER'] }), {
      'GET /my-schools': () => ({ status: 200, body: { data: { schools: [{ schoolId: S1, role: 'ADMIN', name: 'ZŠ Demo' }] } } }),
      [`GET /classes?schoolId=${S1}`]: () => ({ status: 200, body: { data: { classes: [
        cls({ classId: K1, className: '6.I', session: 'limit', canManage: true, canMayor: true, stopDeadline: deadline }),
        cls({ classId: K2, className: '7.C', session: 'running', stopDeadline: deadline }),
      ], serverNow: new Date(Date.now() + skew).toISOString() } } }),
      [`POST /classes/${K1}/session`]: (body) => { posts.push(body); return answer; },
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(labels(els)).toEqual(['Hrát samostatně', 'Vstoupit jako starosta – 6.I', '6.I: Server se vypne za 1:02:05',
      'Prodloužit na 2 hodiny – 6.I', 'Pokračovat ve hře – 6.I', 'Ukončit hru – 6.I', 'Týmy – 6.I', 'Sledovat – 7.C']);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(labels(els)[2]).toBe('6.I: Server se vypne za 1:01:59');
    deadline = new Date(Date.now() + skew + 7_200_000).toISOString();
    await click(els, 'Prodloužit na 2 hodiny – 6.I');
    expect(posts).toEqual([{ schoolId: S1, requestId: 'aaaaaaaa-2c4d-4e5f-8a9b-0c1d2e3f4a5b', action: 'extend' }]);
    expect(labels(els)[2]).toBe('6.I: Server se vypne za 2:00:00');
    await click(els, 'Pokračovat ve hře – 6.I');
    expect(posts[1].action).toBe('resume');
    expect(els.chyba.hidden).toBe(true);
    answer = { status: 409, body: { error: 'invalid_state' } };
    await click(els, 'Pokračovat ve hře – 6.I');
    expect(els.chyba.textContent).toBe('Hra už nečeká na pokračování.');
    answer = { status: 403, body: { error: 'forbidden' } };
    await click(els, 'Prodloužit na 2 hodiny – 6.I');
    expect(els.chyba.textContent).toBe('Hru této třídy nemůžete prodloužit.');
    await vi.advanceTimersByTimeAsync(2 * 3_600_000);
    expect(labels(els)[2]).toBe('6.I: Server se vypíná.');
  });

  it('manager resets a stopped world after two steps and typing the class name; pending reset shows a label', async () => {
    const resets: any[] = [];
    let status = 403;
    const { els } = load(jwt({ 'cognito:groups': ['TEACHER'] }), {
      'GET /my-schools': () => ({ status: 200, body: { data: { schools: [{ schoolId: S1, role: 'ADMIN', name: 'ZŠ Demo' }] } } }),
      [`GET /classes?schoolId=${S1}`]: () => ({ status: 200, body: { data: { classes: [
        cls({ classId: K1, className: '6.I', canManage: true }),
        cls({ classId: K2, className: '7.C', canManage: true, resetPending: true }),
        cls({ classId: P1, className: '8.B', resetPending: true }),
      ] } } }),
      [`POST /classes/${K1}/reset`]: (body) => { resets.push(body); return status === 200 ? { status, body: { data: {} } } : { status, body: { error: 'forbidden' } }; },
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(labels(els)).toEqual(['Hrát samostatně', 'Spustit hru – 6.I', 'Resetovat svět – 6.I', 'Týmy – 6.I', 'Spustit hru – 7.C',
      '7.C – nový svět čeká na spuštění', 'Týmy – 7.C', '8.B – nový svět čeká na spuštění']);
    await click(els, 'Resetovat svět – 6.I');
    expect(els.zprava.textContent).toContain('žákům se vrátí vložené diamanty');
    await click(els, 'Pokračovat');
    const [pole, potvrd] = els.tridy.children;
    expect(potvrd.textContent).toBe('Resetovat svět');
    expect(potvrd.disabled).toBe(true);
    await click(els, 'Resetovat svět');
    expect(resets).toEqual([]);
    pole.value = '6.A';
    pole.listeners[0]();
    expect(potvrd.disabled).toBe(true);
    pole.value = ' 6.I ';
    pole.listeners[0]();
    expect(potvrd.disabled).toBe(false);
    await click(els, 'Resetovat svět');
    expect(resets).toEqual([{ schoolId: S1, requestId: 'aaaaaaaa-2c4d-4e5f-8a9b-0c1d2e3f4a5b' }]);
    expect(els.chyba.textContent).toBe('Svět této třídy nemůžete resetovat.');
    expect(labels(els)).toEqual(['Zpět']);
    status = 200;
    await click(els, 'Zpět');
    await click(els, 'Resetovat svět – 6.I');
    await click(els, 'Pokračovat');
    els.tridy.children[0].value = '6.I';
    els.tridy.children[0].listeners[0]();
    await click(els, 'Resetovat svět');
    expect(els.titulek.textContent).toBe('Svět je resetován.');
  });

  it('a start that never reaches running times out after 15 minutes with a Czech error', async () => {
    const { els, tickets } = load(jwt({ 'cognito:groups': ['TEACHER'] }), {
      'GET /my-schools': () => ({ status: 200, body: { data: { schools: [{ schoolId: S1, role: 'ADMIN' }] } } }),
      [`GET /classes?schoolId=${S1}`]: () => ({ status: 200, body: { data: { classes: [cls({ classId: K1, className: '6.I', canManage: true })] } } }),
      [`POST /classes/${K1}/session`]: () => ({ status: 409, body: { error: 'invalid_state' } }),
      [`GET /classes/${K1}?schoolId=${S1}`]: () => ({ status: 200, body: { data: { session: 'starting' } } }),
    });
    await vi.advanceTimersByTimeAsync(0);
    await click(els, 'Spustit hru – 6.I');
    await click(els, '2 hodiny');
    await vi.advanceTimersByTimeAsync(15 * 60_000 + 10_000);
    expect(tickets).toEqual([]);
    expect(els.chyba.textContent).toBe('Server se nespustil do 15 minut. Zkuste to prosím znovu.');
    expect(labels(els)).toEqual(['Zpět']);
  });

  it('start progress: ~55 s from a save, ~180 s for a reset world; 90 % at the estimate, never 100 %', async () => {
    const { els } = load(jwt({ 'cognito:groups': ['TEACHER'] }), {
      'GET /my-schools': () => ({ status: 200, body: { data: { schools: [{ schoolId: S1, role: 'ADMIN', name: 'ZŠ Demo' }] } } }),
      [`GET /classes?schoolId=${S1}`]: () => ({ status: 200, body: { data: { classes: [cls({ classId: K1, className: '6.I', canManage: true })] } } }),
      [`POST /classes/${K1}/session`]: () => ({ status: 200, body: { data: { session: 'starting' } } }),
      [`GET /classes/${K1}?schoolId=${S1}`]: () => ({ status: 200, body: { data: { session: 'starting' } } }),
    });
    const progress = () => {
      const [bar, text] = els.tridy.children[0].children;
      return { value: Math.round(bar.value), text: text.textContent };
    };
    await vi.advanceTimersByTimeAsync(0);
    await click(els, 'Spustit hru – 6.I');
    await click(els, '45 minut');
    expect(els.zprava.textContent).toBe('Načítá se uložený svět.');
    expect(progress()).toEqual({ value: 0, text: '0 s z obvyklých ~55 s' });
    await vi.advanceTimersByTimeAsync(27_500);
    expect(progress()).toEqual({ value: 45, text: '28 s z obvyklých ~55 s' });
    await vi.advanceTimersByTimeAsync(27_500);
    expect(progress().value).toBe(90);
    await vi.advanceTimersByTimeAsync(14 * 60_000);
    expect(progress().value).toBe(99); // 90 + 9·(1 − e^−t), rounded; the bar never reaches 100 by itself

    const r = load(jwt({ 'cognito:groups': ['TEACHER'] }), {
      'GET /my-schools': () => ({ status: 200, body: { data: { schools: [{ schoolId: S1, role: 'ADMIN', name: 'ZŠ Demo' }] } } }),
      [`GET /classes?schoolId=${S1}`]: () => ({ status: 200, body: { data: { classes: [cls({ classId: K2, className: '7.C', canManage: true, resetPending: true })] } } }),
      [`POST /classes/${K2}/session`]: () => ({ status: 200, body: { data: { session: 'starting' } } }),
      [`GET /classes/${K2}?schoolId=${S1}`]: () => ({ status: 200, body: { data: { session: 'starting' } } }),
    });
    await vi.advanceTimersByTimeAsync(0);
    await click(r.els, 'Spustit hru – 7.C');
    await click(r.els, '45 minut');
    expect(r.els.zprava.textContent).toBe('Vytváří se nový svět, chvíli to potrvá.');
    const [bar, text] = r.els.tridy.children[0].children;
    expect(text.textContent).toBe('0 s z obvyklých ~180 s');
    await vi.advanceTimersByTimeAsync(90_000);
    expect(Math.round(bar.value)).toBe(45);
    expect(text.textContent).toBe('90 s z obvyklých ~180 s');
  });

  it('superadmin: school picker → class → "Hrát za žáka" → a concrete pupil', async () => {
    const { els, tickets } = load(jwt({ 'cognito:groups': ['superadmin'] }), {
      'GET /my-schools': () => ({ status: 200, body: { data: { schools: [
        { schoolId: S2, role: 'SUPERADMIN', name: null },
        { schoolId: S1, role: 'SUPERADMIN', name: 'Demoškola' },
      ] } } }),
      [`GET /classes?schoolId=${S1}`]: () => ({ status: 200, body: { data: { classes: [cls({ classId: K1, className: '6.I', session: 'running', canManage: true, canMayor: true })] } } }),
      [`GET /classes/${K1}?schoolId=${S1}`]: () => ({ status: 200, body: { data: { pupils: [{ studentId: P1, name: 'Tomáš N.', slot: 1 }] } } }),
      [`POST /classes/${K1}/game-ticket`]: () => ok,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(labels(els)).toEqual(['Demoškola', 'Škola 4f0c9a1b']);
    await click(els, 'Demoškola');
    expect(labels(els)).toEqual(['Zpět na školy', 'Hrát samostatně', 'Vstoupit jako starosta – 6.I', 'Hrát za žáka – 6.I', 'Prodloužit na 2 hodiny – 6.I', 'Ukončit hru – 6.I', 'Týmy – 6.I']);
    await click(els, 'Zpět na školy');
    expect(labels(els)).toEqual(['Demoškola', 'Škola 4f0c9a1b']);
    await click(els, 'Demoškola');
    await click(els, 'Hrát za žáka – 6.I');
    expect(labels(els)).toEqual(['Tomáš N.']);
    await click(els, 'Tomáš N.');
    expect(tickets).toEqual([{ schoolId: S1, as: 'pupil', studentId: P1 }]);
    expect(els.hra.src).toBe('openttd.html#w=' + encodeURIComponent(WSS) + '&n=' + encodeURIComponent('Hráč'));
  });

  it('teacher deep link #s&c[&as=pupil&sid] requests that ticket directly', async () => {
    const { tickets } = load(jwt({ 'cognito:groups': ['superadmin'] }), { [`POST /classes/${K1}/game-ticket`]: () => ok }, `#s=${S1}&c=${K1}&as=pupil&sid=${P1}`);
    await vi.advanceTimersByTimeAsync(0);
    expect(tickets).toEqual([{ schoolId: S1, as: 'pupil', studentId: P1 }]);
  });

  describe('team editor (Týmy, PUT …/slots)', () => {
    const A = 'a0000000-2c4d-4e5f-8a9b-0c1d2e3f4a5b';
    const B = 'b0000000-2c4d-4e5f-8a9b-0c1d2e3f4a5b';
    const C = 'c0000000-2c4d-4e5f-8a9b-0c1d2e3f4a5b';
    const D = 'd0000000-2c4d-4e5f-8a9b-0c1d2e3f4a5b';
    const H = 'e0000000-2c4d-4e5f-8a9b-0c1d2e3f4a5b'; // enrolled, but not on this teacher's list
    const view = (session = 'stopped') => ({ status: 200, body: { data: {
      session,
      pupils: [
        { studentId: B, name: 'Bára', slot: 1 }, { studentId: A, name: 'Adam', slot: 1 },
        { studentId: D, name: 'Čeněk', slot: 1 }, { studentId: C, name: 'Cyril', slot: null },
      ],
      slots: [
        { slot: 1, studentIds: [B, A, D], company: 0, companyName: 'Adam a spol.' },
        { slot: 2, studentIds: [H], company: 1, companyName: 'Hvězda' },
        { slot: 4, studentIds: [], company: 3, companyName: 'Rychlík' },
        { slot: 5, studentIds: [], company: null, companyName: null },
      ],
    } } });
    const rows = (els: any) => els.tridy.children.filter((c: any) => c.className === 'radek-tymu')
      .map((r: any) => ({ name: r.children[0].textContent, input: r.children[1] }));
    const type = (els: any, name: string, value: string) => {
      const { input } = rows(els).find((r: any) => r.name === name);
      input.value = value;
      input.listeners[0]();
    };
    function open(routes: Record<string, (body: any) => { status: number; body: any }>, session = 'stopped', uuid?: () => string) {
      const gets: number[] = [];
      const r = load(jwt({ 'cognito:groups': ['TEACHER'] }), {
        'GET /my-schools': () => ({ status: 200, body: { data: { schools: [{ schoolId: S1, role: 'TEACHER', name: 'ZŠ Demo' }] } } }),
        [`GET /classes?schoolId=${S1}`]: () => ({ status: 200, body: { data: { classes: [cls({ classId: K1, className: '6.I', session, canManage: true })] } } }),
        [`GET /classes/${K1}?schoolId=${S1}`]: () => { gets.push(1); return view(session); },
        ...routes,
      }, '', uuid);
      return { ...r, gets };
    }

    it('lists pupils by Czech name with their team, flags pupils without a team, ownerless companies and hidden pupils', async () => {
      const { els } = open({});
      await vi.advanceTimersByTimeAsync(0);
      await click(els, 'Týmy – 6.I');
      expect(els.titulek.textContent).toBe('Týmy – 6.I');
      expect(els.zprava.textContent).toBe('Žáci se stejným číslem týmu (1–15) hrají spolu jednu firmu, nejvýš 3 v týmu. Bez týmu: 1 – ti se můžou jen dívat.');
      expect(rows(els).map((r: any) => [r.name, r.input.value, r.input.min, r.input.max])).toEqual([
        ['Adam', '1', '1', '15'], ['Bára', '1', '1', '15'], ['Cyril', '', '1', '15'], ['Čeněk', '1', '1', '15'],
      ]);
      expect(labels(els).filter(Boolean)).toEqual([
        'Tým 4: Rychlík (bez členů) – žák s tímto číslem firmu převezme.',
        'Další žáci mimo váš seznam (1) zůstávají ve svých týmech.',
        'Uložit týmy', 'Zpět',
      ]);
      await click(els, 'Zpět');
      expect(els.titulek.textContent).toBe('ZŠ Demo');
      expect(labels(els)).toContain('Týmy – 6.I');
    });

    it('a running game warns that moved pupils must reconnect', async () => {
      const { els } = open({}, 'running');
      await vi.advanceTimersByTimeAsync(0);
      await click(els, 'Týmy – 6.I');
      expect(labels(els)[0]).toBe('Hra běží: přesunutý žák se musí znovu připojit. Jeho vklady zůstávají u původní firmy.');
    });

    it('refuses a missing, out-of-range or fractional team number and a team of four without calling the wallet', async () => {
      const puts: any[] = [];
      const { els } = open({ [`PUT /classes/${K1}/slots`]: (b) => { puts.push(b); return { status: 200, body: { data: {} } }; } });
      await vi.advanceTimersByTimeAsync(0);
      await click(els, 'Týmy – 6.I');
      await click(els, 'Uložit týmy');
      expect(els.chyba.textContent).toBe('Každý žák musí mít číslo týmu 1 až 15.');
      for (const bad of ['0', '16', '2.5', 'x']) {
        type(els, 'Cyril', bad);
        await click(els, 'Uložit týmy');
        expect(els.chyba.textContent).toBe('Každý žák musí mít číslo týmu 1 až 15.');
      }
      type(els, 'Cyril', '1');
      await click(els, 'Uložit týmy');
      expect(els.chyba.textContent).toBe('V týmu 1 jsou víc než 3 žáci.');
      expect(els.chyba.hidden).toBe(false);
      expect(puts).toEqual([]);
    });

    it('saves every enrolled pupil exactly once (hidden pupils keep their team), then reloads', async () => {
      const puts: any[] = [];
      const { els, gets } = open({ [`PUT /classes/${K1}/slots`]: (b) => { puts.push(b); return { status: 200, body: { data: {} } }; } });
      await vi.advanceTimersByTimeAsync(0);
      await click(els, 'Týmy – 6.I');
      type(els, 'Cyril', ' 2 ');
      type(els, 'Čeněk', '4');
      await click(els, 'Uložit týmy');
      expect(puts).toEqual([{ schoolId: S1, requestId: 'aaaaaaaa-2c4d-4e5f-8a9b-0c1d2e3f4a5b', slots: [
        { slot: 1, studentIds: [A, B] },
        { slot: 2, studentIds: [C, H] },
        { slot: 4, studentIds: [D] },
      ] }]);
      expect(gets).toHaveLength(2);
      expect(els.chyba.hidden).toBe(true);
      expect(els.zprava.textContent).toBe('Týmy uloženy.');
    });

    it('maps wallet refusals to Czech; keeps the requestId after a network or 5xx error, new one after a 4xx', async () => {
      let answer: any = { status: 403, body: { error: 'forbidden' } };
      const ids: string[] = [];
      let n = 0;
      const { els } = open({
        [`PUT /classes/${K1}/slots`]: (b) => {
          ids.push(b.requestId);
          if (answer === 'network') throw new Error('offline');
          return answer;
        },
      }, 'stopped', () => `aaaaaaaa-2c4d-4e5f-8a9b-0c1d2e3f4a${String(n++).padStart(2, '0')}`);
      await vi.advanceTimersByTimeAsync(0);
      await click(els, 'Týmy – 6.I');
      type(els, 'Cyril', '2');
      const save = async () => { await click(els, 'Uložit týmy'); return els.chyba.textContent; };
      expect(await save()).toBe('Týmy této třídy nemůžete upravit.');
      answer = { status: 409, body: { error: 'game_resetting' } };
      expect(await save()).toBe('Svět se právě resetuje, zkuste to za chvíli.');
      answer = { status: 409, body: { error: 'invalid_state' } };
      expect(await save()).toBe('Tým, jehož firma už skončila, nejde měnit.');
      answer = { status: 400, body: { error: 'invalid_request' } };
      expect(await save()).toBe('Seznam žáků se mezitím změnil. Otevřete týmy znovu.');
      answer = { status: 503, body: { error: 'busy' } };
      expect(await save()).toBe('Týmy se nepodařilo uložit.');
      answer = 'network';
      expect(await save()).toBe('Týmy se nepodařilo uložit.');
      expect(els.tridy.children.find((b: any) => b.textContent === 'Uložit týmy').disabled).toBe(false);
      // each 4xx burns its id; the 503 and the network error reuse the same one (contract §2.3)
      expect(ids.map((id) => id.slice(-2))).toEqual(['00', '01', '02', '03', '04', '04']);
    });

    it('a class the teacher may not see or that fails to load shows only Zpět', async () => {
      for (const [status, text] of [[403, 'Týmy této třídy nemůžete upravit.'], [500, 'Žáky se nepodařilo načíst.']] as const) {
        const { els } = open({ [`GET /classes/${K1}?schoolId=${S1}`]: () => ({ status, body: { error: 'x' } }) });
        await vi.advanceTimersByTimeAsync(0);
        await click(els, 'Týmy – 6.I');
        expect(els.chyba.textContent).toBe(text);
        expect(labels(els)).toEqual(['Zpět']);
      }
    });
  });

  describe('pupil self-start (D26)', () => {
    const UUID1 = 'aaaaaaaa-2c4d-4e5f-8a9b-0c1d2e3f4a5b';
    const own = (session: string, startBlocked: string | null = null) => ({ classId: K1, className: '6.I', session, startBlocked });
    const other = { classId: K2, className: '7.C', session: 'running', own: false };
    const joined = 'openttd.html#w=' + encodeURIComponent(WSS) + '&n=' + encodeURIComponent('Hráč');
    const bar = (els: any) => els.tridy.children.map((c: any) => c.className);

    /** A pupil whose wallet answers follow `state`; `sessions` lists the own class like the wallet does (starting or live). */
    function pupil(cookie = '') {
      const state = {
        own: own('stopped') as any, others: [] as any[], sessions: 200 as number | 'network', polls: 0,
        start: { status: 200, body: { data: { session: 'starting' } } } as any, starts: [] as any[], ticket: ok as any,
      };
      const r = load(jwt({ 'custom:student_id': 's-1' }), {
        'GET /me/sessions': () => {
          state.polls++;
          if (state.sessions === 'network') throw new Error('offline');
          if (state.sessions !== 200) return { status: state.sessions, body: { error: 'internal' } };
          const mine = ['starting', 'running', 'limit'].includes(state.own?.session) ? [{ classId: K1, className: '6.I', session: state.own.session, own: true }] : [];
          return { status: 200, body: { data: { sessions: [...mine, ...state.others], ownClass: state.own } } };
        },
        'POST /me/session': (b) => {
          state.starts.push(b);
          if (state.start === 'network') throw new Error('offline');
          return state.start;
        },
        'POST /me/game-ticket': (b) => (typeof state.ticket === 'function' ? state.ticket(b) : state.ticket),
      }, '', undefined, cookie);
      return { ...r, state };
    }

    it('own world stopped and startable → the start screen with one button, no ticket request', async () => {
      const { els, tickets } = pupil();
      await vi.advanceTimersByTimeAsync(0);
      expect(els.titulek.textContent).toBe('Svět tvé třídy teď neběží.');
      expect(els.zprava.textContent).toBe('Zapni si ho – poběží 2 hodiny, pak se sám uloží a vypne.');
      expect(labels(els)).toEqual(['Zapnout svět na 2 hodiny']);
      expect(tickets).toEqual([]);
      const button = els.tridy.children[0];
      await vi.advanceTimersByTimeAsync(30_000);
      expect(els.tridy.children[0]).toBe(button); // an unchanged screen is not redrawn by the poll
    });

    it('start: progress before the POST leaves, then a poll every 10 s and a join once the world runs', async () => {
      const { els, state, tickets } = pupil();
      await vi.advanceTimersByTimeAsync(0);
      els.tridy.children[0].listeners[0](); // the click itself, nothing awaited yet
      expect(els.titulek.textContent).toBe('Zapínám svět…');
      expect(bar(els)).toEqual(['prubeh']); // the button is gone: no double click
      expect(state.starts).toEqual([]);
      state.own = own('starting');
      await vi.advanceTimersByTimeAsync(0);
      expect(state.starts).toEqual([{ action: 'start', requestId: UUID1 }]);
      const polls = state.polls;
      await vi.advanceTimersByTimeAsync(20_000);
      expect(state.polls).toBe(polls + 2);
      expect(tickets).toEqual([]);
      expect(els.zprava.textContent).toBe('Načítá se uložený svět. Připojím tě, jakmile poběží.');
      expect(els.tridy.children[0].children[1].textContent).toBe('20 s z obvyklých ~55 s'); // one bar for the whole wait
      state.own = own('running');
      await vi.advanceTimersByTimeAsync(10_000);
      expect(tickets).toEqual([{ classId: K1 }]);
      expect(els.hra.src).toBe(joined);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(state.polls).toBe(polls + 3); // no poll while playing
    });

    it('start refused with invalid_state (a classmate was first) still waits and joins', async () => {
      const { els, state, tickets } = pupil();
      state.start = { status: 409, body: { error: 'invalid_state' } };
      await vi.advanceTimersByTimeAsync(0);
      state.own = own('starting');
      await click(els, 'Zapnout svět na 2 hodiny');
      expect(els.titulek.textContent).toBe('Zapínám svět…');
      expect(bar(els)).toEqual(['prubeh']);
      state.own = own('running');
      await vi.advanceTimersByTimeAsync(10_000);
      expect(tickets).toEqual([{ classId: K1 }]);
      expect(els.hra.src).toBe(joined);
    });

    it('start refused with pupil_start_blocked shows the reason from the next poll', async () => {
      const { els, state } = pupil();
      state.start = { status: 409, body: { error: 'pupil_start_blocked', reason: 'limit' } };
      await vi.advanceTimersByTimeAsync(0);
      state.own = own('stopped', 'limit');
      await click(els, 'Zapnout svět na 2 hodiny');
      expect(els.titulek.textContent).toBe('Svět tvé třídy teď neběží.');
      expect(els.zprava.textContent).toBe('Dnes už třída svá zapnutí vyčerpala. Zkus to zítra.');
      expect(labels(els)).toEqual([]);
    });

    it('start fails with 500 or a network error → fail screen; "Zkusit znovu" reloads the pupil screen', async () => {
      for (const start of [{ status: 500, body: { error: 'internal' } }, 'network']) {
        const { els, state } = pupil();
        state.start = start;
        await vi.advanceTimersByTimeAsync(0);
        await click(els, 'Zapnout svět na 2 hodiny');
        expect(els.titulek.textContent).toBe('Svět teď nejde zapnout.');
        expect(els.zprava.textContent).toBe('Zkus to prosím za chvíli znovu.');
        expect(labels(els)).toEqual(['Zkusit znovu']);
        const polls = state.polls;
        await vi.advanceTimersByTimeAsync(60_000);
        expect(state.polls).toBe(polls); // the fail screen waits for the pupil
        await click(els, 'Zkusit znovu');
        expect(labels(els)).toEqual(['Zapnout svět na 2 hodiny']);
      }
    });

    it('each startBlocked reason has its text and no start button; the screen keeps polling and joins', async () => {
      for (const [reason, text] of [
        ['teacher', 'Teď ho může zapnout jen učitel. Až poběží, připojím tě sám.'],
        ['hours', 'Večer a v noci svět zapnout nejde. Zkus to přes den.'],
        ['limit', 'Dnes už třída svá zapnutí vyčerpala. Zkus to zítra.'],
        ['no_team', 'Nejsi v žádném týmu – požádej učitele o zařazení.'],
        ['something_new', 'Teď ho může zapnout jen učitel. Až poběží, připojím tě sám.'],
      ]) {
        const { els, state, tickets } = pupil();
        state.own = own('stopped', reason);
        await vi.advanceTimersByTimeAsync(0);
        expect(els.titulek.textContent).toBe('Svět tvé třídy teď neběží.');
        expect(els.zprava.textContent).toBe(text);
        expect(labels(els)).toEqual([]);
        state.own = own('running');
        await vi.advanceTimersByTimeAsync(10_000);
        expect(tickets).toEqual([{ classId: K1 }]);
        expect(els.hra.src).toBe(joined);
      }
    });

    it('a world started by a teacher or classmate joins the waiting pupil; the start button is gone while connecting', async () => {
      const { els, state, tickets } = pupil();
      await vi.advanceTimersByTimeAsync(0);
      expect(labels(els)).toEqual(['Zapnout svět na 2 hodiny']);
      state.own = own('running');
      await vi.advanceTimersByTimeAsync(10_000);
      expect(labels(els)).toEqual([]);
      expect(state.starts).toEqual([]);
      expect(tickets).toEqual([{ classId: K1 }]);
      expect(els.hra.src).toBe(joined);
    });

    it('a block lifted by the teacher brings the start button back within one poll', async () => {
      const { els, state } = pupil();
      state.own = own('stopped', 'teacher');
      await vi.advanceTimersByTimeAsync(0);
      expect(labels(els)).toEqual([]);
      state.own = own('stopped');
      await vi.advanceTimersByTimeAsync(10_000);
      expect(labels(els)).toEqual(['Zapnout svět na 2 hodiny']);
    });

    it('arriving while the own world starts: boot screen, failed polls keep it, joins when running', async () => {
      const { els, state, tickets } = pupil();
      state.own = own('starting');
      await vi.advanceTimersByTimeAsync(0);
      expect(els.titulek.textContent).toBe('Zapínám svět…');
      expect(bar(els)).toEqual(['prubeh']);
      expect(tickets).toEqual([]); // no ticket request before the world runs
      for (const failure of [500, 'network'] as const) {
        state.sessions = failure;
        const polls = state.polls;
        await vi.advanceTimersByTimeAsync(20_000);
        expect(state.polls).toBe(polls + 2);
        expect(els.titulek.textContent).toBe('Zapínám svět…');
        expect(bar(els)).toEqual(['prubeh']);
      }
      state.sessions = 200;
      state.own = own('running');
      await vi.advanceTimersByTimeAsync(10_000);
      expect(tickets).toEqual([{ classId: K1 }]);
      expect(els.hra.src).toBe(joined);
    });

    it('a start that never reaches running gives the fail screen after 15 minutes, also when the polls fail', async () => {
      for (const failure of [200, 500] as const) {
        const { els, state, tickets } = pupil();
        state.own = own('starting');
        await vi.advanceTimersByTimeAsync(0);
        state.sessions = failure;
        await vi.advanceTimersByTimeAsync(15 * 60_000);
        expect(els.titulek.textContent).toBe('Zapínám svět…');
        await vi.advanceTimersByTimeAsync(10_000);
        expect(els.titulek.textContent).toBe('Svět teď nejde zapnout.');
        expect(labels(els)).toEqual(['Zkusit znovu']);
        expect(tickets).toEqual([]);
        state.sessions = 200;
        await click(els, 'Zkusit znovu');
        expect(els.titulek.textContent).toBe('Zapínám svět…');
        expect(bar(els)).toEqual(['prubeh']);
      }
    });

    it('own world stopping → the saving notice, then the start button', async () => {
      const { els, state } = pupil();
      state.own = own('stopping');
      await vi.advanceTimersByTimeAsync(0);
      expect(els.titulek.textContent).toBe('Svět se právě ukládá.');
      expect(els.zprava.textContent).toBe('Za chvilku ho půjde zapnout znovu.');
      expect(labels(els)).toEqual([]);
      state.own = own('stopped');
      await vi.advanceTimersByTimeAsync(10_000);
      expect(els.titulek.textContent).toBe('Svět tvé třídy teď neběží.');
      expect(labels(els)).toEqual(['Zapnout svět na 2 hodiny']);
    });

    it('own world stopped and another class running → start the own one or watch the other', async () => {
      const { els, state, tickets } = pupil();
      state.others = [other];
      await vi.advanceTimersByTimeAsync(0);
      expect(labels(els)).toEqual(['Zapnout svět své třídy', 'Dívat se – 7.C']);
      state.own = own('starting');
      await click(els, 'Zapnout svět své třídy');
      expect(state.starts).toEqual([{ action: 'start', requestId: UUID1 }]);
      expect(els.titulek.textContent).toBe('Zapínám svět…');
      expect(tickets).toEqual([]);

      const blocked = pupil();
      blocked.state.others = [other];
      blocked.state.own = own('stopped', 'hours');
      await vi.advanceTimersByTimeAsync(0);
      expect(labels(blocked.els)).toEqual(['Dívat se – 7.C']);
    });

    it('a /me/sessions answer that arrives after the click does not replace the boot screen', async () => {
      const r = pupil();
      await vi.advanceTimersByTimeAsync(0);
      const get = r.ctx.fetch;
      let clicked = false;
      let box: any;
      // The pupil clicks while the 10 s poll is in flight; that poll still answers "stopped".
      r.ctx.fetch = (url: string, init: any) => {
        if (!clicked && url.endsWith('/me/sessions')) {
          clicked = true;
          r.els.tridy.children[0].listeners[0]();
          box = r.els.tridy.children[0];
          const stale = get(url, init);
          r.state.own = own('starting');
          return stale;
        }
        return get(url, init);
      };
      await vi.advanceTimersByTimeAsync(10_000);
      expect(clicked).toBe(true);
      expect(r.state.starts).toHaveLength(1);
      expect(r.els.titulek.textContent).toBe('Zapínám svět…');
      expect(r.els.tridy.children).toEqual([box]); // the same progress bar: the stale answer drew nothing
    });

    it('session end while playing returns the pupil to the gate: saving notice, then the start button', async () => {
      const { els, state, ctx, tickets } = pupil();
      state.own = own('running');
      await vi.advanceTimersByTimeAsync(0);
      expect(els.hra.src).toBe(joined);
      state.own = own('stopping');
      state.ticket = { status: 409, body: { error: 'no_session' } };
      await vi.advanceTimersByTimeAsync(90_000);
      expect(ctx.document.body.classList.remove).toHaveBeenCalledWith('hraje');
      expect(els.hra.src).toBe('about:blank');
      expect(els.titulek.textContent).toBe('Svět se právě ukládá.');
      state.own = own('stopped');
      await vi.advanceTimersByTimeAsync(10_000);
      expect(labels(els)).toEqual(['Zapnout svět na 2 hodiny']);
      expect(tickets).toHaveLength(2); // the join and the refused refresh, nothing after
      // … and the pupil can start and join again
      state.ticket = ok;
      state.own = own('running');
      await click(els, 'Zapnout svět na 2 hodiny');
      expect(els.hra.src).toBe(joined);
    });

    it('session end while another class runs: saving notice over the class list, then the start button; watching stops the poll', async () => {
      const { els, state, ctx } = pupil();
      state.others = [other];
      state.own = own('running');
      await vi.advanceTimersByTimeAsync(0);
      await click(els, 'Hrát – 6.I');
      expect(els.hra.src).toBe(joined);
      state.own = own('stopping');
      state.ticket = { status: 409, body: { error: 'no_session' } };
      await vi.advanceTimersByTimeAsync(90_000);
      expect(ctx.document.body.classList.remove).toHaveBeenCalledWith('hraje');
      expect(els.titulek.textContent).toBe('Svět se právě ukládá.');
      expect(els.zprava.textContent).toBe('Za chvilku ho půjde zapnout znovu.');
      expect(labels(els)).toEqual(['Dívat se – 7.C']);
      const watch = els.tridy.children[0];
      await vi.advanceTimersByTimeAsync(10_000);
      expect(els.tridy.children[0]).toBe(watch); // an unchanged list is not redrawn by the poll
      state.own = own('stopped');
      await vi.advanceTimersByTimeAsync(10_000);
      expect(els.titulek.textContent).toBe('Doprava');
      expect(els.zprava.textContent).toBe('Vyber hodinu.');
      expect(labels(els)).toEqual(['Zapnout svět své třídy', 'Dívat se – 7.C']);
      state.ticket = ok;
      await click(els, 'Dívat se – 7.C');
      expect(els.hra.src).toBe(joined);
      const polls = state.polls;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(state.polls).toBe(polls); // no poll while watching
    });

    it('own start with another class live: joins the own world by itself once it runs', async () => {
      for (const start of [{ status: 200, body: { data: { session: 'starting' } } }, { status: 409, body: { error: 'invalid_state' } }]) {
        const { els, state, tickets } = pupil();
        state.others = [other];
        state.start = start;
        await vi.advanceTimersByTimeAsync(0);
        state.own = own('starting');
        await click(els, 'Zapnout svět své třídy');
        expect(bar(els)).toEqual(['prubeh']);
        state.own = own('running');
        await vi.advanceTimersByTimeAsync(10_000);
        expect(tickets).toEqual([{ classId: K1 }]); // no class list in between
        expect(els.hra.src).toBe(joined);
      }
    });

    it('a failed ticket right after the boot stops the progress bar and offers a retry that joins', async () => {
      for (const [ticket, title] of [
        [{ status: 503, body: { error: 'busy' } }, 'Hru teď nejde spustit.'],
        [() => { throw new Error('offline'); }, 'Chyba spojení'],
      ] as const) {
        const { els, state } = pupil();
        await vi.advanceTimersByTimeAsync(0);
        state.own = own('running');
        state.ticket = ticket;
        await click(els, 'Zapnout svět na 2 hodiny');
        expect(els.titulek.textContent).toBe(title);
        expect(labels(els)).toEqual(['Zkusit znovu']); // the progress bar is gone
        const polls = state.polls;
        await vi.advanceTimersByTimeAsync(60_000);
        expect(labels(els)).toEqual(['Zkusit znovu']);
        expect(state.polls).toBe(polls); // waits for the pupil
        state.ticket = ok;
        await click(els, 'Zkusit znovu');
        expect(els.hra.src).toBe(joined);
      }
    });

    it('an expired login ends the poll loop with the login link; a refresh that only fails keeps it', async () => {
      for (const status of [401, 503]) {
        const { els, state, ctx } = pupil();
        await vi.advanceTimersByTimeAsync(0);
        const get = ctx.fetch;
        let refreshes = 0;
        ctx.fetch = (url: string, init: any) => {
          if (!url.endsWith('/auth/refresh')) return get(url, init);
          refreshes++;
          return Promise.resolve({ ok: false, status, json: async () => ({}) });
        };
        await vi.advanceTimersByTimeAsync(51 * 60_000); // the token is within 10 min of its expiry
        if (status === 503) {
          expect(refreshes).toBeGreaterThan(1);
          expect(labels(els)).toEqual(['Zapnout svět na 2 hodiny']);
          continue;
        }
        expect(refreshes).toBe(1);
        expect(els.titulek.textContent).toBe('Nejste přihlášeni');
        expect(els.odkaz.hidden).toBe(false);
        expect(labels(els)).toEqual([]); // a start button could only fail
        const polls = state.polls;
        await vi.advanceTimersByTimeAsync(10 * 60_000);
        expect(refreshes).toBe(1);
        expect(state.polls).toBe(polls);
      }
    });

    it('a hidden tab does not poll; the poll resumes within 10 s of coming back', async () => {
      for (const ownClass of [own('stopped'), undefined]) { // the start screen and the old-wallet wait
        const { state, ctx } = pupil();
        state.own = ownClass;
        await vi.advanceTimersByTimeAsync(0);
        const polls = state.polls;
        ctx.document.hidden = true;
        await vi.advanceTimersByTimeAsync(120_000);
        expect(state.polls).toBe(polls);
        ctx.document.hidden = false;
        await vi.advanceTimersByTimeAsync(10_000);
        expect(state.polls).toBe(polls + 1);
      }
    });

    it('a second class-list click during the join: buttons are disabled and only the last game refreshes tickets', async () => {
      const { els, state, ctx, tickets } = pupil();
      state.others = [other];
      state.own = own('running');
      await vi.advanceTimersByTimeAsync(0);
      const [play, watch] = els.tridy.children;
      watch.listeners[0]();
      expect([play.disabled, watch.disabled]).toEqual([true, true]);
      play.listeners[0](); // the harness still fires a disabled button: the refresh loop must hold on its own
      await vi.advanceTimersByTimeAsync(0);
      expect(tickets).toEqual([{ classId: K2 }, { classId: K1 }]);
      // 7.C ends while the pupil plays in 6.I
      state.ticket = (b: any) => (b.classId === K2 ? { status: 409, body: { error: 'no_session' } } : ok);
      await vi.advanceTimersByTimeAsync(90_000);
      expect(tickets.slice(2)).toEqual([{ classId: K1 }]);
      expect(ctx.document.body.classList.remove).not.toHaveBeenCalled(); // not thrown out of the running game
      expect(els.hra.src).toBe(joined);
    });

    it('an old wallet without ownClass behaves as before, also after a no_session ticket', async () => {
      const { els, state, tickets } = pupil();
      state.own = undefined;
      state.others = [{ classId: K1, className: '6.I', session: 'starting', own: true }];
      state.ticket = { status: 409, body: { error: 'no_session' } };
      await vi.advanceTimersByTimeAsync(0);
      expect(els.titulek.textContent).toBe('Hodina Dopravy teď neběží.');
      expect(els.zprava.textContent).toBe('Počkej, až ji učitel spustí – připojím tě sám.');
      state.others = [{ classId: K1, className: '6.I', session: 'running', own: true }];
      state.ticket = ok;
      await vi.advanceTimersByTimeAsync(10_000);
      expect(tickets).toEqual([{ classId: K1 }, { classId: K1 }]);
      expect(els.hra.src).toBe(joined);
    });

    it('language comes from the educraft_lang cookie, Czech otherwise', async () => {
      const de = pupil('theme=dark; educraft_lang=de');
      await vi.advanceTimersByTimeAsync(0);
      expect(de.els.titulek.textContent).toBe('Die Welt deiner Klasse läuft gerade nicht.');
      expect(labels(de.els)).toEqual(['Welt für 2 Stunden einschalten']);
      de.state.own = own('starting');
      await click(de.els, 'Welt für 2 Stunden einschalten');
      expect(de.els.titulek.textContent).toBe('Die Welt wird eingeschaltet…');
      expect(de.els.tridy.children[0].children[1].textContent).toBe('0 s von üblichen ~55 s');
      for (const cookie of ['educraft_lang=fr', 'xeducraft_lang=de', '']) {
        const cs = pupil(cookie);
        await vi.advanceTimersByTimeAsync(0);
        expect(labels(cs.els)).toEqual(['Zapnout svět na 2 hodiny']);
      }
    });

    it('every text has all five languages with the same placeholders', () => {
      const src = readFileSync(join(ROOT, 'educraft/brana.js'), 'utf8');
      const T: Record<string, Record<string, string>> = vm.runInNewContext('(' + /var T = (\{[\s\S]*?\n  \});/.exec(src)![1] + ')');
      const holes = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
      expect(Object.keys(T).length).toBeGreaterThan(30);
      for (const [key, row] of Object.entries(T)) {
        expect(Object.keys(row).sort(), key).toEqual(['cs', 'de', 'en', 'es', 'sk']);
        for (const lang of Object.keys(row)) {
          expect(row[lang].trim(), `${key}.${lang}`).not.toBe('');
          expect(holes(row[lang]), `${key}.${lang}`).toBe(holes(row.cs));
        }
      }
    });

    describe('manager lock', () => {
      function school(classes: () => any[], session: (body: any) => { status: number; body: any }) {
        return load(jwt({ 'cognito:groups': ['TEACHER'] }), {
          'GET /my-schools': () => ({ status: 200, body: { data: { schools: [{ schoolId: S1, role: 'ADMIN', name: 'ZŠ Demo' }] } } }),
          [`GET /classes?schoolId=${S1}`]: () => ({ status: 200, body: { data: { classes: classes() } } }),
          [`POST /classes/${K1}/session`]: session,
        });
      }

      it('locks and unlocks pupil starts; a class without pupilStart (old wallet) or without canManage has no button', async () => {
        let pupilStart = true;
        let answer = 200;
        const posts: any[] = [];
        const { els } = school(() => [
          cls({ classId: K1, className: '6.I', canManage: true, pupilStart }),
          cls({ classId: K2, className: '7.C', canManage: true }),
          cls({ classId: P1, className: '8.B', pupilStart: true }),
        ], (body) => {
          posts.push(body);
          if (answer !== 200) return { status: answer, body: { error: 'internal' } };
          pupilStart = body.action === 'unlock';
          return { status: 200, body: { data: { pupilStart } } };
        });
        await vi.advanceTimersByTimeAsync(0);
        expect(labels(els)).toEqual(['Hrát samostatně', 'Spustit hru – 6.I', 'Resetovat svět – 6.I', 'Týmy – 6.I', 'Zakázat žákům zapínání světa – 6.I',
          'Spustit hru – 7.C', 'Resetovat svět – 7.C', 'Týmy – 7.C', '8.B – hra neběží']);
        await click(els, 'Zakázat žákům zapínání světa – 6.I');
        expect(posts).toEqual([{ schoolId: S1, requestId: UUID1, action: 'lock' }]);
        expect(els.chyba.hidden).toBe(true);
        expect(labels(els)).toContain('Povolit žákům zapínání světa – 6.I');
        expect(labels(els)).not.toContain('Zakázat žákům zapínání světa – 6.I');
        await click(els, 'Povolit žákům zapínání světa – 6.I');
        expect(posts[1]).toEqual({ schoolId: S1, requestId: UUID1, action: 'unlock' });
        expect(labels(els)).toContain('Zakázat žákům zapínání světa – 6.I');
        answer = 500;
        await click(els, 'Zakázat žákům zapínání světa – 6.I');
        expect(els.chyba.textContent).toBe('Nastavení se nepodařilo změnit.');
      });

      it('the lock button is there in every session state of a managed class', async () => {
        for (const session of ['running', 'limit', 'starting', 'stopping']) {
          const { els } = school(() => [cls({ classId: K1, className: '6.I', session, canManage: true, pupilStart: false })], () => ({ status: 200, body: { data: {} } }));
          await vi.advanceTimersByTimeAsync(0);
          expect(labels(els).at(-1)).toBe('Povolit žákům zapínání světa – 6.I');
        }
      });

      it('stop confirmation: "Ukončit a zakázat žákům zapínání" locks, then stops; not offered when already locked', async () => {
        let pupilStart = true;
        let lock = 200;
        const posts: any[] = [];
        const { els } = school(() => [cls({ classId: K1, className: '6.I', session: 'running', canManage: true, pupilStart })], (body) => {
          posts.push(body.action);
          return body.action === 'lock' && lock !== 200 ? { status: lock, body: { error: 'internal' } } : { status: 200, body: { data: {} } };
        });
        await vi.advanceTimersByTimeAsync(0);
        await click(els, 'Ukončit hru – 6.I');
        expect(labels(els)).toEqual(['Ano, ukončit hru', 'Ukončit a zakázat žákům zapínání', 'Zpět']);
        await click(els, 'Ukončit a zakázat žákům zapínání');
        expect(posts).toEqual(['lock', 'stop']);
        expect(els.titulek.textContent).toBe('Hra se ukončuje.');
        expect(els.chyba.hidden).toBe(true);
        // a failed lock is reported, the game is still ended
        lock = 500;
        await click(els, 'Zpět');
        await click(els, 'Ukončit hru – 6.I');
        await click(els, 'Ukončit a zakázat žákům zapínání');
        expect(posts).toEqual(['lock', 'stop', 'lock', 'stop']);
        expect(els.titulek.textContent).toBe('Hra se ukončuje.');
        expect(els.chyba.textContent).toBe('Nastavení se nepodařilo změnit.');
        pupilStart = false;
        await click(els, 'Zpět');
        await click(els, 'Ukončit hru – 6.I');
        expect(labels(els)).toEqual(['Ano, ukončit hru', 'Zpět']);
      });
    });
  });

  describe('in-game wallet', () => {
    const pupilTicket = { status: 200, body: { data: { url: WSS, expiresAt: 'x', role: 'pupil', playerName: 'Tomáš N.' } } };
    const sessions = () => ({ status: 200, body: { data: { sessions: [{ classId: K1, className: '6.I', session: 'running', own: true }] } } });
    const me = (walletTenths: number, company: number | null = 2, session = 'running') =>
      () => ({ status: 200, body: { data: { walletTenths, game: { company, session } } } });
    const replies = (els: any) => els.hra.contentWindow.postMessage.mock.calls.map((c: any[]) => c[0]).filter((m: any) => m.t === 'edumise-wallet');

    it('a pupil in their own class gets #p=1; the game reads the balance through the gate', async () => {
      const { els, fromGame } = load(jwt({ 'custom:student_id': 's-1' }), {
        'GET /me/sessions': sessions, 'POST /me/game-ticket': () => pupilTicket, 'GET /me': me(123, null),
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(els.hra.src).toBe('openttd.html#w=' + encodeURIComponent(WSS) + '&n=' + encodeURIComponent('Tomáš N.') + '&p=1');
      await fromGame({ t: 'edumise-wallet-get' });
      await fromGame({ t: 'edumise-wallet-get' }, {});
      await fromGame({ t: 'edumise-wallet-get' }, els.hra.contentWindow, 'https://evil.example');
      expect(replies(els)).toEqual([{ t: 'edumise-wallet', walletTenths: 123, hasCompany: false, deposit: false, message: '' }]);
      expect(els.hra.contentWindow.postMessage.mock.calls.at(-1)[1]).toBe('https://ottd.edumise.educraft.cz');
    });

    it('a deposit keeps its requestId over 503 and network errors and answers with the Kč amount', async () => {
      const bodies: any[] = [];
      let n = 0;
      const { els, fromGame } = load(jwt({ 'custom:student_id': 's-1' }), {
        'GET /me/sessions': sessions, 'POST /me/game-ticket': () => pupilTicket, 'GET /me': me(73),
        'POST /me/deposits': (b) => { bodies.push(b); return n++ === 0 ? { status: 503, body: { error: 'busy' } } : { status: 200, body: { data: { txId: 't', seq: 1, pounds: b.amountTenths * 150, state: 'reserved' } } }; },
      });
      await vi.advanceTimersByTimeAsync(0);
      await fromGame({ t: 'edumise-deposit', amountTenths: 50 });
      await fromGame({ t: 'edumise-deposit', amountTenths: 50 }); // second one while the first runs: dropped
      await vi.advanceTimersByTimeAsync(5000);
      expect(bodies).toEqual([
        { requestId: 'aaaaaaaa-2c4d-4e5f-8a9b-0c1d2e3f4a5b', amountTenths: 50 },
        { requestId: 'aaaaaaaa-2c4d-4e5f-8a9b-0c1d2e3f4a5b', amountTenths: 50 },
      ]);
      expect(replies(els)).toEqual([{ t: 'edumise-wallet', walletTenths: 73, hasCompany: true, deposit: true, message: 'Vklad 307 500 Kč odeslán, ve hře se objeví za chvilku.' }]);
    });

    it('a refused deposit answers with the Czech reason; bad amounts are ignored', async () => {
      const bodies: any[] = [];
      const { els, fromGame } = load(jwt({ 'custom:student_id': 's-1' }), {
        'GET /me/sessions': sessions, 'POST /me/game-ticket': () => pupilTicket, 'GET /me': me(5),
        'POST /me/deposits': (b) => { bodies.push(b); return { status: 409, body: { error: 'insufficient_funds' } }; },
      });
      await vi.advanceTimersByTimeAsync(0);
      await fromGame({ t: 'edumise-deposit', amountTenths: 0 });
      await fromGame({ t: 'edumise-deposit', amountTenths: 1.5 });
      await fromGame({ t: 'edumise-deposit', amountTenths: 10 });
      expect(bodies).toHaveLength(1);
      expect(replies(els)).toEqual([{ t: 'edumise-wallet', walletTenths: 5, hasCompany: true, deposit: true, message: 'Nemáš dost diamantů.' }]);
    });

    it('a pupil watching another class gets no wallet', async () => {
      const bodies: any[] = [];
      const { els, fromGame } = load(jwt({ 'custom:student_id': 's-1' }), {
        'GET /me/sessions': sessions, 'GET /me': me(100),
        'POST /me/game-ticket': () => ({ status: 200, body: { data: { url: WSS, expiresAt: 'x', role: 'spectator', playerName: 'Tomáš N.' } } }),
        'POST /me/deposits': (b) => { bodies.push(b); return { status: 200, body: { data: { pounds: 1 } } }; },
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(els.hra.src).not.toContain('p=1');
      await fromGame({ t: 'edumise-deposit', amountTenths: 10 });
      expect(bodies).toEqual([]);
      expect(replies(els)).toEqual([]);
    });
  });
});
