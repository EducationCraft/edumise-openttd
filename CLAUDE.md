# EduMise OpenTTD (fork)

Fork OpenTTD pro EduMise Doprava: WASM klient v prohlizeci (`ottd.edumise.educraft.cz`) + dedikovany
server pro kazdou tridu (ECS Fargate), napojeny na diamantovou penezenku EduMise (`educraft-wallet`).
Vetev `educraft` = integracni vetev (zaklad pro PR).

**Podrobna dokumentace (architektura, zivotni cyklus hry, ekonomika, reset sveta, deploy runbook,
naklady) je v repu `EducationCraft/edumise-docs`** (lokalne `/devel/verca/educraft/edumise-docs`) —
pred vetsi zmenou ji precti tam. Zavazna specifikace penez a protokolu: `educraft-wallet/docs/CONTRACT.md`
(rozhodnuti D1–D25, §4 GameScript, §5 patche serveru, §6 server). Zde jsou zamery, invarianty, prikazy a gotchas.
`master` = cisty mirror upstream OpenTTD — nic vlastniho tam necommitovat; zdroj pravdy je tip `origin/educraft`
(lokalni klony byvaji dny pozadu; build ze stareho HEAD = regres na produkci).

## Co se nesmi rozbit

- **Single-player WASM musi dal fungovat.** Bez `#w=` v URL je to obycejna hra s danovym
  GameScriptem; `penezenka=0` = presne puvodni danovy skript.
- **Klient a server ze STEJNEHO git SHA.** Porovnava se jen git hash network revision; jiny SHA =
  desync / odmitnuty join. Tag Docker image serveru = SHA nasazeneho `openttd.wasm`.
- **Web build z plneho klonu, ne z worktree.** `build-web.sh` mountuje do Dockeru jen koren repa;
  `.git` worktree ukazuje mimo → build nezna revizi a vznikne klient, ktery se k serveru nepripoji.
- **Upstream diff minimalni** a kazdy hunk zapsany v `educraft/README.md` sekce „Upstream diff“.
  Vse EduCraft-specificke patri do `educraft/` a `bin/game/edumise_dane/`.
- **D1:** 1 💎 = £6 100 = 250 100 Kč (od 2026-10-17, driv 61 500 Kč; `EDU_POUNDS_PER_TENTH = 610` v herni penezence,
  wallet `MILLIPOUNDS_PER_TENTH = 610000`). `LOAN_INTERVAL = 75000`, `max_loan = 300000` = 4 kroky = 12 300 000 Kč
  (≈ 49,2 💎; krok 3 075 000 Kč). Plati pro
  vsechny buildy vc. single-playeru.
- **Penize jen exactly-once pres wallet ops.** Jedna sekvence `seq` na hru (D4), GS aplikuje jen
  `lastSeq + 1` a drzi `lastSeq` + ring vysledku v savu. `seq` se NIKDY neresetuje — ani pri resetu
  sveta (novy svet navazuje od `baseSeq`, wallet ho pojmenuje `<gameKey>.<resetId>`).
- **GameScript je autorita pro penize ve hre** (deity mode): vklady, zachrany, granty/pokuty/dane
  starosty, startovni kapital. Bridge nic nepripisuje sam. GS vlastni i pauzu (D8).
- **Starosta = spectator** (D21): zadna firma, jen chat; pravomoci jen jako ops z webu.
- **Tymy = sloty 1–3 zaku, max 15** (= `max_companies`), meni se jen pres wallet `PUT …/slots` (D20).
  Vklady a dluh patri firme, ne tymu. Savegame je zdroj pravdy pro vazbu firma → slot (D17).
- **Admission vynucuje server** (patch A5, `edu_admit`), proxy dava kazdemu zakovi vlastni loopback IP (D6).
- **Zadne secrets v env.** Jen SSM SecureString `/edumise-doprava/prod/*` (tabulka v `educraft/server/README.md`).
- **Nikdy dva servery nad jednim savem:** ECS service `minHealthyPercent 0 / maxHealthyPercent 100`
  (stary task se ulozi na SIGTERM, az pak startuje novy). Entrypoint odmitne novou mapu, kdyz chybi
  `current.sav`, ale existuji snapshoty.
- `ladeni=0` na serverech (jen harness ma 1). `.nut` soubory maji UTF-8 BOM schvalne (cestina).
- CSP: zadne inline skripty; `educraft-csp-game` je oddelena policy, `educraft-csp-enforce` nerozsirovat.

## Zamery poslednich funkci

- **Dane podle ceske legislativy** (`main.nut`, hlavicka) — priznani za kalendarni rok Y se zuctuje
  k 1. 4. Y+1 z presnych rocnich udaju (`GSCompany.GetAnnualExpenseValue`, rozsireni forku; ne ze ctvrtleti —
  okno ctvrtleti se posouvalo a dan nesedela). Zaklad = vynosy − provoz, udrzba, uroky, odpisy
  (vozidla 5 let, stavby 30 let); `EXPENSES_OTHER` (dary, vklady, dane, pokuty) se nepocita. Zaklad na
  tisice dolu, sazba 21 % (starosta 0–50 %, plati sazba k 31. 12.). Ztrata 2 roky zpet (vratka) + 5 let
  dopredu, zalohy 40 % / 25 % podle posledni zname dane (30 000 / 150 000 Kc). Evidence v Kc v `stav`,
  stare savy se prevedou lazy v `Zaznam()`. Test: harness `tax_law`, `tax_settlement`, `--slow` pres 1. 4.
- **Startovni kapital** — dar (ne pujcka) `EDU_KAPITAL = 10 000 000 Kč` kazde firme po loan-init
  (`wallet.nut` `Kapital()`). `w.kapital[c]` = kolik uz dostala; zvyseni castky dorovna rozdil
  (`true` = stary 1 000 000 Kč). Neni to op ani zaznam ve walletu. GS setting `kapital=0` ho vypne
  (harness potrebuje firmy 0/0).
- **Reset sveta** (D24, „Resetovat svět“ v brane, jen pri `stopped`): wallet vrati zakum vklady,
  zrusi vazby firem, **tymy zustanou**. Bridge pri dalsim bootu dostane `reset_pending`, presune
  `save/` + `snapshots/` do `/data/archive/<resetId>/` a restartuje task; nova mapa se adoptuje s `baseSeq`.
  Kazdy krok je idempotentni (crash = opakovani pri dalsim bootu).
- **Cekani na dostupnost serveru** — wallet hlasi `running` uz po hello, WSS (`<gameKey>.ottd-server…`, A zaznam TTL 60)
  ale odpovi az o chvili pozdeji. Brana proto sonduje WebSocket bez listku (`serverOdpovida`, max 60 s),
  listek se nespotrebuje. (Komentar v `brana.js` jeste mluvi o load balanceru — ALB je od 2026-10-24 pryc.)
- **„Ukončit hru“** (spravce tridy) = `POST …/session {action:"stop"}`: server ulozi svet a vypne se;
  pristi spusteni pokracuje ze savu.
- **Zivotnost serveru 2 h** — wallet `stopDeadline` (start a kazde „Prodloužit na 2 hodiny“ = ted + 2 h,
  nesčítá se), ale nikdy pres tvrdy strop `start + 4 h` (`hardStopAt`; pak `409 session_max_reached`, server se vypne i s hraci a trida se musi spustit znovu); vypnuti hlida wallet job `session-deadline`, ne server. Bridge po `limit` (`SESSION_MONTHS`, od 2026-10-18 1200 mesicu = v ramci 4 h nedosazitelne)
  uz server NEzastavuje: hlasi `{action:"limit", resumeSeq}` (wallet stary resumeSeq ignoruje), polluje dal a 10 min / 1 min pred deadline pise
  varovani do chatu (`say`). „Pokračovat ve hře“ = wallet `resumeSeq` + 1 → bridge posle GS sid
  `<sessionId>.r<resumeSeq>` (jiny sid = nove okno; restart serveru okno zachova).
  Odpocet v brane/EduMise pocita `stopDeadline - serverNow` (hodiny walletu), ne hodiny PC.
- **Velke mapy (4096², `edumise#11`)** — `openttd.cfg` `savegame_format = zlib:1` (lzma = ~12 s stall pri kazdem save/joinu,
  klienti padali po 20 s); blokovy tile loop pro mapy >= 2048² (`src/landscape.cpp`, test `EduTileLoopBlocks`).
  Bridge: 1 h bez klientu → rcon `pause` (nezavisle na pauze GS, ops cekaji), prvni klient → `unpause`;
  `network.pause_on_join 1` nastavuje bridge pres rcon (ne v cfg — zmena cfg = novy SHA). Proxy loguje `client disconnected`
  (`by`, `quietInS`, `bufferedB`). Brana obnovuje listek jen ve viditelne zalozce a po 403/404/409 prestane.
- **Jmeno hrace** jde z listku do WASM pres `#n=` (`os/emscripten/pre.js`); prazdne jmeno hra odmitne.

## Kde co je

| Cesta | Co |
|---|---|
| `educraft/README.md` | build webu, CSP, brana, deploy webu, **Upstream diff** (kazdy hunk) |
| `educraft/index.html`, `educraft/brana.js` | brana: `POST api.educraft.cz/auth/refresh`, vyber tridy/role, listek, start/stop/reset, tymy (`PUT …/slots`) |
| `os/emscripten/{pre.js,shell.html,openttd-shell.js}` | CSP-safe shell (zadny inline JS); `#w=` server tridy, `#p=1` most penezenky, `#n=` jmeno |
| `educraft/server/` | `README.md` (architektura, SSM, odchylky od kontraktu), `Dockerfile`, `entrypoint.sh`, `openttd.cfg` (`ini_version` nutny), `build.sh` |
| `educraft/server/gateway/src/` | Node 20 / TS: `proxy.ts` (WSS), `admin.ts`, `bridge.ts` (wallet, objekt `T` = casovani), `ssm.ts`, `dns.ts` (Route 53) |
| `educraft/server/infra/` | CDK v2, stack `EdumiseDopravaStack`: service per `games.json`, EFS, ECR, Lambda `edumise-doprava-tls-renew`; bez ALB |
| `educraft/server/gs_harness.py`, `game_client.py`, `it/` | integracni testy GS + serveru |
| `bin/game/edumise_dane/` | GameScript: `main.nut` (dane), `wallet.nut` (protokol), `info.nut` (settings); do WASM pres `--preload-file bin/game` |
| `src/network/network_edu.*`, `src/edu_wallet_gui.*`, `src/tests/test_edu_*.cpp`, `test_tile_loop_blocks.cpp` | C++ patche a jejich testy |

Node 20 je zamerna odchylka od root Node 24: gateway `Dockerfile` `node:20-slim`, CI, Lambda `edumise-doprava-tls-renew` = `nodejs20.x`.

## Prikazy

```bash
./educraft/build-web.sh                       # WASM → build/openttd.{html,js,wasm,data}, Docker+emsdk, ~15 min cold
./educraft/server/build.sh                    # image edumise-doprava-{server,gateway}:<git SHA>
cmake -S . -B build-dedicated -DOPTION_DEDICATED=ON -DCMAKE_BUILD_TYPE=RelWithDebInfo
cmake --build build-dedicated -j"$(nproc)" --target openttd openttd_test
build-dedicated/openttd_test "Edu*,LOAN*"     # C++ testy patchu
python3 educraft/server/gs_harness.py         # GS + server, ~5 min (--slow ~20 min); potrebuje build-dedicated/openttd + OpenGFX
TAG=<sha> ./educraft/server/it/run.sh         # IT proti realnemu serveru (Docker, Linux)
cd educraft/server/gateway && ./node_modules/.bin/vitest run && ./node_modules/.bin/tsc --noEmit
cd educraft/server/infra   && ./node_modules/.bin/vitest run && ./node_modules/.bin/tsc --noEmit
```

Node binarky volat primo, NIKDY `npm run` / `npm test`. CI: jen `.github/workflows/ci.yml` „EduCraft tests“
(gateway + infra, push/PR na `educraft`); ostatni workflows jsou upstream.

## Deploy

- Runbook: `EducationCraft/edumise-docs` `docs/deploy.md` (vc. aktualne nasazeneho SHA) + `educraft/README.md` (web) a `educraft/server/README.md` (server).
- **Web z plneho `git clone` tipu `origin/educraft`, ne z worktree** (Docker mountuje jen koren repa, `.git` worktree ukazuje
  mimo → klient bez revize, k serveru se nepripoji). Root pravidlo „cisty worktree `origin/main`“ tu neplati.
- Web (odchylka od root `s3 sync`): po souborech `aws s3 cp` do bucketu `ottd.edumise.educraft.cz` — `build/openttd.*`,
  `educraft/index.html`, `educraft/brana.js` **a `os/emscripten/openttd-shell.js`** (v README chybi), vse `--cache-control no-cache`
  s explicitnim `--content-type`; pak invalidace CloudFront `E14AEJ36SUV76M` `/*`.
- Server: `cd educraft/server/infra && ./node_modules/.bin/cdk diff -c imageTag=<sha> -c adminPublicKey=<hex> -c walletClientId=<id>`
  (pak `deploy`; `walletBase` default v `cdk.json`, `certificateArn` uz nebrat). `-c` hodnoty se nikde neukladaji → vycist z bezici
  task definition (`ADMIN_AUTHORIZED_KEY`, `WALLET_CLIENT_ID`). Vzdy nejdriv `cdk diff` (ma to byt jen imageTag).
- Klient (WASM) a server image VZDY ze stejneho SHA; kazda zmena `openttd.cfg` / C++ = rebuild obou.

## Gotchas

- **`games.json` musi obsahovat VSECHNY zive sluzby** pred `cdk deploy` (porovnat s `aws ecs list-services --cluster edumise-doprava`).
  Chybejici gameKey = CDK smaze service tridy (+ access point; EFS `RETAIN`, data zustanou) → trida nejde spustit.
- **`cdk deploy` s novym `imageTag` zastavi vsechny bezici tridy** (odpoji zaky) — mimo vyuku; setrnejsi je per-service
  `register-task-definition` (oba kontejnery) + `update-service --task-definition`.
- **Nikdy restart tridniho serveru mimo wallet** (`force-new-deployment`): session visi na `starting`, alarmy
  `edumise-doprava-hello-outside-session` / `session-stuck`. Start/stop jen pres branu / wallet.
- **GameScript**: pri zvyseni `GetVersion()` v `info.nut` (ted 5) nechat `MinVersionToLoad()` = 1 (`Load()` snese chybejici klice);
  jinak OpenTTD zahodi data GS ze savu vsech trid (incident 2026-10-17).
- Origin `https://ottd.edumise.educraft.cz` musi zustat v `CorsHelper.ALLOWED_ORIGINS` (`rustometr-backend/public`) + CORS
  API Gateway `hyesstf4ek` a v `ALLOWED_ORIGINS` walletu.
- `tls/bundle` v SSM pise jen Lambda `edumise-doprava-tls-renew`.
- Upstream soubory (README, COMPILING, CONTRIBUTING, CODINGSTYLE, changelog, `docs/`) needitovat; EduCraft dokumentace patri do `educraft/`.
- Castky v UI, dokumentaci i komunikaci v Kc (libry × 41), libry jen u internich konstant v kodu.
- Overovani joinu/dropu: headless rig nebo normalni zalozka, ne tab ovladany Chrome rozsirenim (falesne „client too slow“).

## Souvisejici

- `EducationCraft/edumise-docs`, `EducationCraft/educraft-wallet` (`/wallet/*` pro branu a bridge), `edumetr-tests/fe-cases/tests/doprava/` (E2E proti live brane).
- Upstream API pro GameScript: `src/script/api/*.hpp`.
