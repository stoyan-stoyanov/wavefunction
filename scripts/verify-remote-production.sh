#!/usr/bin/env bash
# Tag-time smoke check. Pairing with the signed app is verified separately.
set -euo pipefail
cd "$(dirname "$0")/.."

fetch() {
  curl --fail --silent --show-error --retry 2 --max-time 20 "$@"
}

site=https://remote.wavefunction.si
echo 'Checking relay readiness and the web client’s relay address'
test "$(fetch https://relay.wavefunction.si/health)" = ok
fetch "$site/" | grep -F 'name="relay" content="wss://relay.wavefunction.si/v1"' >/dev/null

echo 'Checking the deployed browser client against this checkout'
fetch "$site/app.js" | cmp remote/public/app.js -
fetch "$site/sw.js" | cmp remote/public/sw.js -

echo 'Checking the Apple app association and JSON response type'
association="$site/.well-known/apple-app-site-association"
fetch "$association" | cmp ios/apple-app-site-association -
response=$(fetch -o /dev/null -w '%{http_code} %{content_type}' "$association")
test "${response%%;*}" = '200 application/json'
