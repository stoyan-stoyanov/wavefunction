#!/bin/sh
set -eu
cd "$(dirname "$0")"
if [ "${VERCEL:-}" = 1 ]; then
  npm --prefix ../frontend ci --include=dev --ignore-scripts --no-audit --no-fund
  build=$(mktemp -d)
  curl -fsSL https://go.dev/dl/go1.27.5.linux-amd64.tar.gz -o "$build/go.tgz"
  echo "174b28eaedab04ef98bf14ee72d24122d14f66fcde618c76028b61d9f88fff91  $build/go.tgz" | sha256sum -c -
  tar xzf "$build/go.tgz" -C "$build"
  export PATH="$build/go/bin:$PATH" GOROOT="$build/go"
fi
mkdir -p dist
# Ship the same checksum-verified offline diagram renderer as the native app.
cache="${XDG_CACHE_HOME:-$HOME/.cache}/wavefunction-diagrams"
mkdir -p "$cache"
DERIVED_FILE_DIR="$cache" TARGET_BUILD_DIR="$PWD" UNLOCALIZED_RESOURCES_FOLDER_PATH=dist sh ../ios/build-diagrams.sh
node ../frontend/build-remote.mjs
cp "$(go env GOROOT)/lib/wasm/wasm_exec.js" dist/
cp "$(go env GOROOT)/LICENSE" dist/go-license.txt
GOOS=js GOARCH=wasm go build -trimpath -ldflags="-s -w" -o dist/channel.wasm channel/main.go
cp public/* dist/
mkdir -p dist/.well-known
cp ../ios/apple-app-site-association dist/.well-known/
cp ../src-tauri/icons/android/mipmap-xxxhdpi/ic_launcher.png dist/icon-192.png
cp ../src-tauri/icons/icon.png dist/icon-512.png
cp ../src-tauri/icons/ios/AppIcon-512@2x.png dist/icon-maskable.png
cp ../src-tauri/icons/ios/AppIcon-60x60@3x.png dist/apple-touch-icon.png
cp ../frontend/node_modules/jsqr/LICENSE dist/jsqr-license.txt
node --input-type=module <<'JS'
import {readFileSync, writeFileSync} from "node:fs";
const url = new URL(process.env.WAVEFUNCTION_REMOTE_RELAY);
if (url.pathname !== '/v1' || url.username || url.password || url.search || url.hash ||
    (url.protocol !== 'wss:' && !(url.protocol === 'ws:' && url.hostname === 'localhost' && !process.env.VERCEL))) {
  throw new Error('Set WAVEFUNCTION_REMOTE_RELAY to the secure relay URL ending in /v1');
}
const file = "dist/index.html";
writeFileSync(file,readFileSync(file,"utf8").replaceAll("RELAY_ENDPOINT",url.href));
JS
