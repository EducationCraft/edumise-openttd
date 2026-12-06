# EduMise Doprava — class game server

Contract: `educraft-wallet/docs/CONTRACT.md` §4–§6 (part B). One Fargate task per class game,
started only for a lesson (`desiredCount` 1/0 from the wallet):

```
browser WASM ──wss──▶ <gameKey>.ottd-server.edumise.educraft.cz:443 ──▶ gateway:443 (TLS) ──tcp from 127.77.x.y──▶ openttd:3979
                                                 gateway ──admin port (X25519, encrypted)──▶ openttd:3977
                                                 gateway ──https M2M + X-Game-Token──▶ api.educraft.cz/wallet/game/*
```

| Path | What |
|---|---|
| `Dockerfile`, `entrypoint.sh`, `openttd.cfg` | native dedicated OpenTTD from this checkout + OpenGFX + the `EduMise — daně` GameScript |
| `gateway/` | Node 20: WSS proxy (tickets, loopback source IP per pupil), admin-port client, bridge to the wallet |
| `infra/` | CDK: VPC (public, no NAT), cluster `edumise-doprava`, EFS, ECR, one service per `games.json` entry, TLS renewal Lambda (`infra/lambda/renew-cert.ts`) |
| `it/` | local docker-compose run against the real server; `browser-sync.sh` = real WASM clients in headless Chromium (below) |

## Build and test

```bash
./educraft/server/build.sh                     # both images, tagged with the git SHA
cd educraft/server/gateway && npm ci && npm test && npm run typecheck
cd educraft/server/infra && npm ci && npm test
TAG=<sha> ./educraft/server/it/run.sh          # needs docker; Linux (network_mode: host)
```

The server image must be built from the same SHA as the deployed WASM client: only the git
hash of the network revision is compared, and `build.sh` passes it in via `.ottdrev`.

## Browser sync rig (`it/browser-sync.sh`)

Answers two questions the other tests cannot: does a real browser client stay connected to a real
server on a fresh 4096 x 4096 map, and how much slower may the pupil's machine be before it drops
(EducationCraft/edumise#11). Run it before every deploy that changes the server or the WASM client,
and whenever a change touches simulation order or state (0 desyncs over >= 10 minutes).

```bash
./educraft/build-web.sh && ./educraft/server/build.sh        # client and server from the same SHA
cd educraft/server/gateway && npm ci && npm i --no-save playwright && npx playwright install chromium
TAG=<sha> ./educraft/server/it/browser-sync.sh               # 2 clients, 10 min; exit 1 on a drop or desync
TAG=<sha> CONTROL=1 CLIENTS=3 PHASES=1:120,2:300,4:300,6:300 ./educraft/server/it/browser-sync.sh
```

| Variable | Default | Meaning |
|---|---|---|
| `TAG` / `SERVER_BIN` + `SERVER_SHARE` | – | server image `edumise-doprava-server:$TAG`, or a native `openttd` plus a folder with `baseset/` (OpenGFX), `game/edumise_dane` and `lang/` |
| `BUILD_DIR` | `<repo>/build` | `openttd.{html,js,wasm,data}` of the same SHA |
| `CLIENTS` | 2 | browser clients, one Chromium process each (~1 GB RAM per client) |
| `PHASES` | `1:600` | `<CPU throttle>:<seconds>,…`; a throttle is CDP `Emulation.setCPUThrottlingRate`, set after the join |
| `CONTROL` | 0 | the first N clients are never throttled (tells a slow client from a server stall) |
| `SAVE_EVERY` | 300 | `save current` every N seconds, like the bridge; 0 = never |
| `PROFILE_S`, `PROFILE_DELAY_S` | 0, 0 | seconds of CDP sampling profile of the first client (Profiler domain only), started that many seconds after the join; prints self time per function and writes `client.cpuprofile`. Function names need a client linked with `--profiling-funcs` |
| `OUT` | `it/browser-sync-out` | `server.log`, `browser-sync.jsonl` (a sample every 5 s) |

What the rig does instead of the gateway and the wallet (`browser-sync.ts`):

- serves the client and proxies `ws://127.0.0.1:8377/g/c000000000001?t=x` to the game port; no tickets,
  each socket gets its own `127.77.0.x` source address like `proxy.ts`. `pre.js` accepts that URL form.
- joins the admin port with a throwaway X25519 key and sends what the bridge sends: `setting
  network.pause_on_join 1`, GameScript `hello`, `adopt`, `session{run:true}` and a `ping` every 10 s
  (without them the GameScript keeps the world paused), `save current` every 5 minutes.
- nobody sends `edu_admit`: the clients stay spectators. A spectator runs the same simulation.

Per client and phase it reports: dropped or not (browser socket closed / gone from the server's
`status`), the largest `frame-lag` the server saw, and `tick ms` = main-thread time inside
`requestAnimationFrame` per 27 ms tick slot (simulation + drawing). At 27 ms a client has no slack left.
Drops under a throttle are a measurement, not a failure; only an all-`1` run must stay clean.

Never drive the page with DevTools open or the CDP Debugger domain enabled: WASM then runs several
times slower and clients drop for a reason no pupil ever hits.

## Secrets (SSM SecureString, never env)

| Parameter | Value |
|---|---|
| `/edumise-doprava/prod/admin-private-key` | X25519 secret key of the bridge, hex. Its public key goes to the task as `ADMIN_AUTHORIZED_KEY` (context `adminPublicKey`). |
| `/edumise-doprava/prod/wallet-client-secret` | Cognito app client `edumise-doprava-bridge` secret |
| `/edumise-doprava/prod/games/<gameKey>/game-token` | `hex(HMAC-SHA256(gameTokenMaster, "game:"+gameKey))` |
| `/edumise-doprava/prod/games/<gameKey>/ticket-key` | `hex(HMAC-SHA256(ticketMaster, "ticket:"+gameKey))`; the gateway HMACs tickets with the hex-decoded bytes |
| `/edumise-doprava/prod/tls/bundle` | `{"cert","key"}` PEM of the Let's Encrypt wildcard `*.ottd-server.edumise.educraft.cz`. Written only by Lambda `edumise-doprava-tls-renew`, never by hand. |

Generate the admin key pair locally:

```bash
cd educraft/server/gateway && node --input-type=module -e "import {x25519} from '@noble/curves/ed25519.js';
const s=x25519.utils.randomSecretKey(); console.log(Buffer.from(s).toString('hex'), Buffer.from(x25519.getPublicKey(s)).toString('hex'))"
```

## Deploy (handover — not executed)

1. TLS: no ACM certificate; the renewal Lambda puts the wildcard into SSM `tls/bundle` (see below).
2. Put the SSM parameters above (per game after the wallet enrolled the class).
3. Push both images to ECR `edumise-doprava-server` / `edumise-doprava-gateway` with the SHA tag.
4. Add the class to `infra/games.json` (`{"gameKey": "c<12 hex of classId>"}`, value from the wallet), then
   `cdk deploy -c imageTag=<sha> -c adminPublicKey=<hex> -c walletClientId=<id> -c walletBase=<url>`.
5. DNS: nothing to do; each gateway writes its own `<gameKey>.ottd-server…` A record.
6. CSP `educraft-csp-game` (CloudFront `E14AEJ36SUV76M`): `connect-src 'self' https://api.educraft.cz wss://*.ottd-server.edumise.educraft.cz`.
7. Wallet side (§6.6): `ecs:UpdateService` / `ecs:DescribeServices` on `service/edumise-doprava/doprava-*`.
8. Rebuild and redeploy the WASM client from the same SHA (`educraft/build-web.sh`).

Never run two tasks of one game: the service uses `minHealthyPercent 0 / maxHealthyPercent 100`,
so a replacement stops the old task (and its SIGTERM save) before the new one starts.

## Direct access (no ALB)

The ALB cost a fixed ~$16–20/month for a few hours of lessons, so browsers connect straight to the
class's task. Who may connect is unchanged: the gateway admits only wallet tickets, OpenTTD listens on
`127.0.0.1` only, and the task security group opens nothing but 443.

- **Name.** At start the gateway UPSERTs `A <gameKey>.ottd-server.edumise.educraft.cz` (TTL 60, zone
  `Z05772991Q99U0Y3XXBDS`) to its public IP from `checkip.amazonaws.com`. The task role may change only
  that one record. A stopped task leaves the record pointing at a released IP: harmless, TLS fails
  there and the wallet issues tickets only for a live session.
- **TLS.** The gateway serves the same handler on :443 with `tls/bundle` (read once at start; a session
  lasts ≤ 4 h). The image gives `node` `cap_net_bind_service`, it still runs as uid 1000.
- **Certificate.** Lambda `edumise-doprava-tls-renew` runs daily at 03:00 UTC and renews when < 30 days
  are left (LE DNS-01, TXT `_acme-challenge.ottd-server…` only). First run after deploy:
  `aws lambda invoke --function-name edumise-doprava-tls-renew --region eu-central-1 /dev/stdout`
  → `{"renewed":true,"daysLeft":89}`.
- **Floods.** At most 300 sockets per listener (`MAX_CONNECTIONS`), WebSocket messages ≤ 1 MiB;
  a socket without a valid ticket is closed right after the handshake (4401).
- **Alarms → SNS `educraft-alerts`.** `edumise-doprava-tls-renew-failed` (renewal threw; 30 days of
  daily retries before expiry) and `edumise-doprava-direct-access-failed` (a gateway logged
  `direct access failed`: no bundle, :443 bind or DNS; nobody can join that class until it is fixed).
- **Client.** The wallet issues `wss://<gameKey>.ottd-server.edumise.educraft.cz/g/<gameKey>?t=…`;
  `pre.js` still accepts the old ALB host; drop it at the next client release. CSP `educraft-csp-game` needs
  `wss://*.ottd-server.edumise.educraft.cz` in `connect-src`.
- **ALB removed 2026-10-24** (stack, A alias `ottd-server.edumise.educraft.cz`, ACM cert). It took two
  deploys: CloudFormation does not detach target groups from an ECS service, so a task definition without
  8080 is rejected while the service still references one; after the ALB went the stale references were
  cleared with `aws ecs update-service --load-balancers '[]'` (desiredCount untouched).
  The gateway still listens on plain 8080 inside the task; no SG rule reaches it.

## Deviations from the contract text

- **Config on `/data`.** With `-c`, OpenTTD takes the config file's folder as working dir, personal dir
  and home of `private.cfg` (`fileio.cpp DeterminePaths`), so `-c /config/openttd.cfg` would save to
  `/config/save`. The entrypoint copies the image's `/config/openttd.cfg` to `/data/openttd.cfg` at
  every start and runs `-c /data/openttd.cfg`; saves land in `/data/save` as §6.2 intends.
- `openttd.cfg` needs `[version] ini_version = 8`, otherwise OpenTTD reads bind addresses and admin keys
  from `openttd.cfg` instead of `private.cfg`.
- A failed op travels as `noop`; the bridge posts no result for its ack (the op is already terminal).
- After `limit`, and before the session started (adopt), the bridge ends a save's `hold` with `hello`,
  not `session{run:true}`, so the game stays paused.
