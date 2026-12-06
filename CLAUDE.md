# EduMise OpenTTD (fork)

Fork OpenTTD pro EduMise Doprava: WASM klient v prohlizeci (`ottd.edumise.educraft.cz`) + dedikovany server pro kazdou tridu (ECS Fargate), napojeny na penezenku `educraft-wallet`.
Vetev `educraft` = integracni vetev (zaklad pro PR).

Dokumentace a deploy runbook: repo `EducationCraft/edumise-docs` — pred vetsi zmenou precist. Zavazna specifikace penez a protokolu: `educraft-wallet/docs/CONTRACT.md` (rozhodnuti D1–D24, §4 GameScript, §5 patche serveru, §6 server).

## Co se nesmi rozbit

- **Single-player WASM musi dal fungovat.** Bez `#w=` v URL je to obycejna hra s danovym GameScriptem; `penezenka=0` = presne puvodni danovy skript.
- **Klient a server ze STEJNEHO git SHA** (jinak desync / odmitnuty join). Tag Docker image serveru = SHA nasazeneho `openttd.wasm`.
- **Web build z plneho klonu, ne z worktree** — `build-web.sh` mountuje do Dockeru jen koren repa; z worktree vznikne klient bez revize, ktery se k serveru nepripoji.
- **Upstream diff minimalni** a kazdy hunk zapsany v `educraft/README.md` sekce „Upstream diff“. Vse EduCraft-specificke patri do `educraft/` a `bin/game/edumise_dane/`.
- **D1:** 1 💎 = £6 100 = 250 100 Kč (`EDU_POUNDS_PER_TENTH = 610`, wallet `MILLIPOUNDS_PER_TENTH = 610000`). `LOAN_INTERVAL = 75000`, `max_loan = 300000` (4 kroky). Plati pro vsechny buildy vc. single-playeru.
- **Penize jen exactly-once pres wallet ops.** Jedna sekvence `seq` na hru (D4), GS aplikuje jen `lastSeq + 1` a drzi `lastSeq` + ring vysledku v savu. `seq` se NIKDY neresetuje — ani pri resetu sveta (novy svet navazuje od `baseSeq`).
- **GameScript je autorita pro penize ve hre** (deity mode): vklady, zachrany, granty/pokuty/dane starosty, startovni kapital. Bridge nic nepripisuje sam. GS vlastni i pauzu (D8).
- **Starosta = spectator** (D21): zadna firma, jen chat; pravomoci jen jako ops z webu.
- **Tymy = sloty 1–3 zaku, max 15** (= `max_companies`), meni se jen pres wallet `PUT …/slots` (D20). Vklady a dluh patri firme, ne tymu. Savegame je zdroj pravdy pro vazbu firma → slot (D17).
- **Admission vynucuje server** (patch A5, `edu_admit`), proxy dava kazdemu zakovi vlastni loopback IP (D6).
- **Zadne secrets v env.** Jen SSM SecureString `/edumise-doprava/prod/*` (tabulka v `educraft/server/README.md`).
- **Nikdy dva servery nad jednim savem:** ECS `minHealthyPercent 0 / maxHealthyPercent 100`. Entrypoint odmitne novou mapu, kdyz chybi `current.sav`, ale existuji snapshoty.
- `ladeni=0` na serverech (jen harness ma 1). `.nut` soubory maji UTF-8 BOM schvalne (cestina). `ini_version` v `openttd.cfg` je nutny.
- CSP: zadne inline skripty; `educraft-csp-game` je oddelena policy, `educraft-csp-enforce` nerozsirovat.

## Zamery, ktere nejsou videt z kodu

- **Dane** (`main.nut`) se pocitaji z presnych rocnich udaju (`GSCompany.GetAnnualExpenseValue`, rozsireni forku), ne ze ctvrtleti (okno ctvrtleti se posouvalo). `EXPENSES_OTHER` se do zakladu nepocita. Evidence v Kc v `stav`, stare savy se prevadi lazy v `Zaznam()`. Test: harness `tax_law`, `tax_settlement`, `--slow`.
- **Startovni kapital** (`wallet.nut` `Kapital()`) je dar, ne op ani zaznam ve walletu; `w.kapital[c]` = kolik uz firma dostala, zvyseni castky dorovna rozdil. GS setting `kapital=0` ho vypne (harness potrebuje firmy 0/0).
- **Reset sveta** (D24, jen pri `stopped`): tymy zustanou; bridge presune `save/` + `snapshots/` do `/data/archive/<resetId>/`. Kazdy krok idempotentni (crash = opakovani pri dalsim bootu).
- **Cekani na server:** wallet hlasi `running` driv, nez server prijima spojeni; brana sonduje WebSocket bez listku (`serverOdpovida`, max 60 s), listek se nespotrebuje.
- **Zivotnost serveru:** vypnuti hlida wallet (`stopDeadline`, tvrdy strop `hardStopAt`, job `session-deadline`), ne server. Bridge po `limit` (18 mesicu) server NEzastavuje, hlasi `{action:"limit", resumeSeq}`. „Pokračovat ve hře“ = `resumeSeq` + 1 → GS sid `<sessionId>.r<resumeSeq>` (jiny sid = nove okno; restart serveru okno zachova). Odpocet pocita `stopDeadline - serverNow` (hodiny walletu), ne hodiny PC.
- **Jmeno hrace** jde z listku do WASM pres `#n=` (`os/emscripten/pre.js`); prazdne jmeno hra odmitne.

## Testy

```bash
cd educraft/server/gateway && ./node_modules/.bin/vitest run && ./node_modules/.bin/tsc --noEmit
cd educraft/server/infra && ./node_modules/.bin/vitest run
node --test educraft/brana.test.js                 # pure helpers of the gate
cmake --build build-dedicated -j"$(nproc)" --target openttd openttd_test && build-dedicated/openttd_test "Edu*,LOAN*"
python3 educraft/server/gs_harness.py          # potrebuje build-dedicated/openttd + OpenGFX, ~5 min (--slow ~20 min)
```

Binarky volat primo, NIKDY `npm run` / `npm test`.

## Deploy a komunikace

- Runbook: `EducationCraft/edumise-docs` + `educraft/README.md` (web) a `educraft/server/README.md` (server).
- Deploy serveru restartuje bezici tridni servery → nasazovat MIMO vyuku. Web a server vzdy ze stejneho SHA.
- Castky v UI, dokumentaci i komunikaci v Kc (libry × 41), ne v librach; libry jen u internich konstant v kodu.
- Commity bez zminky o Claude/AI a bez `Co-Authored-By`.
