# Wavefunction Remote for iPhone and iPad

A native SwiftUI client for the Remote Control feature in Wavefunction.
It connects to the production relay using the same pairing code as the web app.
The app targets iOS and iPadOS 26 or later and builds for arm64.

## Run on an Apple silicon Mac

1. Install [Xcode](https://apps.apple.com/app/xcode/id497799835) and finish its first launch.
   Use Xcode 26 or later with a version [compatible with your Mac](https://developer.apple.com/support/xcode/).
2. Install [Go 1.27.5](https://go.dev/dl/). The build phase also finds an isolated install
   in `~/Library/Developer/Wavefunction/go1.27.5`. Xcode builds the Go channel as a static
   archive. The first build needs network access to fetch the pinned WebSocket module
   and the checksum-verified Mermaid bundle for offline diagrams.
3. Double-click [Simulator.command](Simulator.command) to download a missing iOS
   runtime, build the app and run it on an iPhone simulator. Alternatively, open
   [Wavefunction.xcodeproj](Wavefunction.xcodeproj), choose an iPhone or iPad simulator
   and press ⌘R. The script uses `/Applications/Xcode.app` or your `DEVELOPER_DIR`.

## Pair using Simulator

1. Open Wavefunction on Mac, choose **Settings → Remote Control**, turn it on
   and choose **Add a device**. Keep that Mac awake.
2. Press **Control–Shift–Command–4** and drag around the code, including its white border.
   In Simulator, enable **Edit → Automatically Sync Pasteboard** if necessary.
3. Choose **Scan QR code → Paste** in the app. You can also drag a QR screenshot
   into Simulator and select it with **Choose image**. On a real device, scan with
   the camera. Treat the QR code as a temporary secret.
4. Choose **Connect once**. Confirm on the computer only if both six-digit codes match.
   Open a chat and use the pencil button to send a message. **Settings → Disconnect**
   ends the session. Use the model and mode menus when the chat is idle. Tap
   the paperclip to attach files or photos. Review commands and folder requests
   inline, then tap **Approve** or **Decline**. Raising access and granting a
   request use device verification. A one-time session can ask you to create
   a passkey on its first approval without saving the pairing.

With **Connect once**, the session ends after five minutes without interaction
or 30 minutes total. Quitting the app ends the one-time connection.

With **Remember this device**, opening or using the app resets a 24-hour
inactivity timer. You can reopen the app and reconnect during that time without
a passkey prompt. Background updates do not extend access. After 24 hours of
inactivity, **Disconnect**, or turning Remote Control off on the Mac, sign in
with your passkey. Approvals still need a fresh passkey check. Text drafts
stay in memory during reconnection. Check the chat before retrying an interrupted
send. The app never resends it automatically.

If you see **Disconnected**, tap **Sign in with passkey** or scan a new QR code.

In **Projects**, live helpers appear under the chat that started them. Tap a
helper to read its conversation. The desktop archives finished helpers and
brings them back for follow-up work. Choose **… → Show archived** beside the
project name to see that history. Choose **Show active** to return.
Answer requests and approve actions in the parent chat.

## View and save chat content

Replies render Markdown, including tables, lists and code. Tap a diagram or an HTML
or SVG preview to expand it. HTML starts with scripts disabled. For a self-contained
dashboard you trust, turn on **Run embedded scripts offline** in the expanded preview.
Charts that need external scripts or data may be incomplete.

Computer Use stays at the bottom of the chat and updates when the agent takes a
screenshot. It collapses beside the message button when the task finishes and
sits above the input while you write. Tap the header to expand or collapse it.
Screen frames are preview-only. Private takeover and desktop controls stay on the Mac.

Tap a file, image or diagram to preview it. The app shows the thumbnail while
the original loads and reuses recent originals within that chat. Use **Share** to
send the original or choose **Save to Files**. Sent attachments, generated images and linked files travel over
the paired connection. Local files must be in the same granted chat folder used
by the task. For web images the Mac contacts the public image
host. If a file has changed on the Mac, refresh the chat and try again.

## Task notifications

In **Settings → Notifications**, turn on **Allow notifications** and accept the
iOS prompt. Choose alerts for finished or failed tasks, requests for input and
sound. Tap a banner to open the chat. Banners omit the project, title and messages.

The app checks for new events over the paired connection. When iOS suspends
the app, it catches up on return if the same session is still active. Closing
the app or disconnecting ends delivery. This requires the updated desktop.

## Remember this device

Persistent pairing uses Apple's [passkey support](https://developer.apple.com/documentation/authenticationservices/supporting-passkeys).
The app stores its paired connection details in the local Keychain after confirmation.

To enable it for a signed device build, configure the App ID `si.wavefunction.remote`
for Associated Domains and verify the signing team in [Wavefunction.xcconfig](Wavefunction.xcconfig).
The remote web build includes [apple-app-site-association](apple-app-site-association). Verify it is served as JSON at
`https://remote.wavefunction.si/.well-known/apple-app-site-association` over HTTPS
without redirects. The app identifier in that file must match the signed app.
Building locally does not publish this file. Until the association is live, test with
**Connect once**.

## Developer checks

Check helper cleanup and archive visibility offline from the repository root.

```sh
swiftc ios/Wavefunction/Models.swift ios/Tests/Sidebar.swift -o "$TMPDIR/WavefunctionSidebarTest"
"$TMPDIR/WavefunctionSidebarTest"
```

The offline channel tests use the desktop's Python environment in `backend/.venv`.
With the repo's backend dependencies installed and Go on PATH, run from the repo root

```sh
(cd ios/Channel && go vet ./... && go test -count=1 ./...)
```

The optional integration test starts a disposable local desktop fixture. It uses
the production relay to pair, resume after a socket timeout, send a message,
upload an attachment, change modes, decline a challenged approval, answer a question,
check notification events, inspect a diff, retrieve media and
compare a multi-part download byte for byte. It uses synthetic data and
makes no model calls. Run from the repo root on an Apple silicon Mac with Bash

```bash
work=$(mktemp -d)
(cd ios/Channel && go build -buildmode=c-archive -o "$work/libWave.a" .)
swiftc -swift-version 5 -import-objc-header ios/Wavefunction/Bridge.h \
  ios/Wavefunction/{Channel,Identity,Models,PairingImage,Remote,Alerts}.swift ios/Tests/Hosted.swift \
  "$work/libWave.a" -framework CoreFoundation -framework Security -lresolv -o "$work/Hosted"
backend/.venv/bin/python ios/Tests/hosted.py "$work/Hosted"
```

For QR image changes, also run the test inside the simulator. The Mac and
simulator use different image readers. After launching via `Simulator.command`,
run from the repo root with one booted iPhone

```bash
work=$(mktemp -d)
derived="$HOME/Library/Developer/Xcode/DerivedData/WavefunctionRemote/Build/Intermediates.noindex"
archive="$derived/Wavefunction.build/Debug-iphonesimulator/Wavefunction.build/DerivedSources/libWave.a"
xcrun --sdk iphonesimulator swiftc -target arm64-apple-ios26.0-simulator \
  -sdk "$(xcrun --sdk iphonesimulator --show-sdk-path)" -swift-version 5 \
  -import-objc-header ios/Wavefunction/Bridge.h \
  ios/Wavefunction/{Channel,Identity,Models,PairingImage,Remote,Alerts}.swift ios/Tests/Hosted.swift \
  "$archive" -framework CoreFoundation -framework Security -lresolv -o "$work/Hosted"
backend/.venv/bin/python ios/Tests/hosted.py xcrun simctl spawn booted "$work/Hosted"
```
