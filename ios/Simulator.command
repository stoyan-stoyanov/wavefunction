#!/bin/bash
# Double-click to build, install and launch the iPhone Simulator app on Apple silicon.
set -euo pipefail
cd "$(dirname "$0")"
xcode="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"
if [ ! -x "$xcode/usr/bin/xcodebuild" ]; then
  echo "Click Get or Install in the Mac App Store. Leave this window open during the download."
  open 'macappstore://itunes.apple.com/app/id497799835'
  until [ -x "$xcode/usr/bin/xcodebuild" ]; do
    if (( SECONDS >= 7200 )); then
      echo "Xcode hasn't finished installing. Run this again once it's installed."
      exit 1
    fi
    sleep 10
  done
fi
export DEVELOPER_DIR="$xcode"
if ! xcodebuild -checkFirstLaunchStatus >/dev/null 2>&1; then
  echo "Complete the first-launch prompts in Xcode. Leave this window open."
  open "$(dirname "$(dirname "$xcode")")"
  until xcodebuild -checkFirstLaunchStatus >/dev/null 2>&1; do
    if (( SECONDS >= 9000 )); then
      echo "Run this again when Xcode has completed its first launch."
      exit 1
    fi
    sleep 10
  done
fi
export PATH="$HOME/Library/Developer/Wavefunction/go1.27.5/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v go >/dev/null; then
  echo "Install Go 1.27.5, then run this again."
  exit 1
fi
find_phone() {
  xcrun simctl list -j | /usr/bin/python3 -c '
import json,sys
data = json.load(sys.stdin)
choices = []
for runtime in data["runtimes"]:
    key = runtime["identifier"]
    if not runtime.get("isAvailable") or ".iOS-" not in key:
        continue
    version = tuple(map(int, runtime["version"].split(".")))
    if version[0] < 26:
        continue
    phones = [d for d in data["devices"].get(key, []) if d.get("isAvailable") and d["name"].startswith("iPhone")]
    booted = next((d for d in phones if d["state"] == "Booted"), None)
    selected = booted or (phones[0] if phones else {})
    choices.append((bool(booted), bool(phones), version, key, selected.get("udid", "")))
if choices:
    print(*max(choices)[-2:])'
}
selection="$(find_phone)"
if [ -z "$selection" ]; then
  echo "Installing the iOS Simulator runtime…"
  xcodebuild -downloadPlatform iOS
  selection="$(find_phone)"
fi
read -r runtime device <<< "$selection"
[ -n "$runtime" ] || { echo "No iOS 26 or newer runtime found. Check Xcode Settings → Components."; exit 1; }
if [ -z "$device" ]; then
  device="$(xcrun simctl create "iPhone Wavefunction" com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro "$runtime")"
fi
work="$HOME/Library/Developer/Xcode/DerivedData/WavefunctionRemote"
xcodebuild -project Wavefunction.xcodeproj -scheme Wavefunction -configuration Debug \
  -destination "platform=iOS Simulator,id=$device" -derivedDataPath "$work" build
xcrun simctl bootstatus "$device" -b
viewer="$(dirname "$DEVELOPER_DIR")/Applications/DeviceHub.app"
if [ ! -d "$viewer" ]; then
  viewer="$DEVELOPER_DIR/Applications/Simulator.app"
fi
open "$viewer" --args -CurrentDeviceUDID "$device"
xcrun simctl install "$device" "$work/Build/Products/Debug-iphonesimulator/Wavefunction.app"
xcrun simctl launch --terminate-running-process "$device" si.wavefunction.remote
echo "Open Settings → Remote Control → Add a device in Wavefunction on your Mac."
echo "Copy a screenshot of the QR code with Control-Shift-Command-4. In Simulator, tap Scan QR code → Paste."
