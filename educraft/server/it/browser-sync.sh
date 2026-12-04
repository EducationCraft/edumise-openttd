#!/usr/bin/env bash
# Browser sync rig (edumise#11): headless Chromium WASM clients against a real dedicated server on a
# fresh map from ../openttd.cfg (4096 x 4096). See README.md "Browser sync rig" and browser-sync.ts.
#
#   TAG=<sha> ./browser-sync.sh                                  # 2 clients, 10 min, must stay connected
#   TAG=<sha> CONTROL=1 PHASES=1:120,2:300,4:300,6:300 ./browser-sync.sh   # CPU throttle ladder
#
# Server: docker image edumise-doprava-server:$TAG, or SERVER_BIN=<native openttd> with
# SERVER_SHARE=<dir holding baseset/ (with OpenGFX), game/edumise_dane and lang/>. Client: BUILD_DIR (default <repo>/build) from
# the SAME git SHA. Needs `npm ci` in ../gateway and playwright with Chromium (`npm i --no-save
# playwright && npx playwright install chromium` there, or NODE_PATH to an existing install).
set -euo pipefail
cd "$(dirname "$0")"
GW=$PWD/../gateway
ROOT=$PWD/../../..
BUILD_DIR=${BUILD_DIR:-$ROOT/build}
OUT=${OUT:-$PWD/browser-sync-out}
WORK=$(mktemp -d)
NAME=browser-sync-$$
PID=
cleanup() {
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  if [ -n "$PID" ]; then kill "$PID" 2>/dev/null; wait "$PID" 2>/dev/null; fi
  rm -rf "$WORK" || true
}
trap cleanup EXIT
mkdir -p "$OUT" "$WORK/web" "$WORK/data"
chmod 777 "$WORK/data"
export SERVER_LOG=$OUT/server.log RIG_LOG=$OUT/browser-sync.jsonl WEB_DIR=$WORK/web
: > "$RIG_LOG"

for f in openttd.html openttd.js openttd.wasm openttd.data; do ln -s "$BUILD_DIR/$f" "$WEB_DIR/$f"; done
ln -s "${SHELL_JS:-$ROOT/os/emscripten/openttd-shell.js}" "$WEB_DIR/openttd-shell.js"

read -r OPENTTD_ADMIN_SECRET PUBLIC < <(cd "$GW" && node --input-type=module -e "
import { x25519 } from '@noble/curves/ed25519.js';
const s = x25519.utils.randomSecretKey();
console.log(Buffer.from(s).toString('hex'), Buffer.from(x25519.getPublicKey(s)).toString('hex'));")
export OPENTTD_ADMIN_SECRET

if [ -n "${SERVER_BIN:-}" ]; then
  # What entrypoint.sh does, without the image.
  cp ../openttd.cfg "$WORK/data/openttd.cfg"
  for d in "${SERVER_SHARE:?SERVER_SHARE}"/*; do ln -s "$(readlink -f "$d")" "$WORK/data/"; done
  printf '[network]\nserver_name = rig\nclient_name = server\n\n[server_bind_addresses]\n127.0.0.1 =\n\n[admin_authorized_keys]\n%s =\n' "$PUBLIC" > "$WORK/data/private.cfg"
  (cd "$WORK/data" && HOME=$WORK/home XDG_DATA_HOME=$WORK/home/data XDG_CONFIG_HOME=$WORK/home/config \
    exec "$SERVER_BIN" -D -c "$WORK/data/openttd.cfg") > "$SERVER_LOG" 2>&1 &
  PID=$!
else
  # apparmor=unconfined: without it some hosts cannot signal the container, and it never stops.
  docker run -d --name "$NAME" --network host --security-opt apparmor=unconfined \
    -e ADMIN_AUTHORIZED_KEY="$PUBLIC" -v "$WORK/data:/data" "edumise-doprava-server:${TAG:?TAG or SERVER_BIN}" >/dev/null
  docker logs -f "$NAME" > "$SERVER_LOG" 2>&1 &
fi
# Generating a 4096 x 4096 map takes a while.
for _ in $(seq 300); do (echo > /dev/tcp/127.0.0.1/3977) 2>/dev/null && break; sleep 1; done

"$GW/node_modules/.bin/esbuild" browser-sync.ts --bundle --platform=node --format=cjs --log-level=warning \
  --external:playwright --external:ws --outfile="$WORK/rig.cjs"
NODE_PATH=$GW/node_modules${NODE_PATH:+:$NODE_PATH} node "$WORK/rig.cjs"
