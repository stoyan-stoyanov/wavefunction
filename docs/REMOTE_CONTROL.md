# Remote Control (beta)

Remote Control pairs a web browser or the native iOS app with a running Wavefunction desktop. The computer must stay awake and online. No Wavefunction account or hosted database is required. Remote Control is off by default.

## Pair a device

1. Turn on **Settings → Remote Control** and click **Add a device**. Each new pairing shares **all projects and chats**, including future and archived chats. Preview pairings do not transfer to the production site. Scan a new code there.
2. On your phone, open [Wavefunction Remote](https://remote.wavefunction.si) and tap **Scan QR code** or scan with the phone’s camera. You can change the suggested name, icon and color without changing the code. Each invitation is private and expires after two minutes.
3. On your phone, choose **Remember this device** to create a passkey for later access, or **Connect once** to open a single session without creating a passkey at sign-in.
4. Compare the six digits on both screens. Click **Codes match** on the desktop only if they match. New devices can control eligible chats by default. Existing view-only devices keep their permissions.
5. Open a chat from **Projects**. Tap the pencil in the bottom right to write a message. Close the input with **×** to keep your draft. On a phone, scroll up to reveal the chat controls and down to hide them. Swipe right from the left edge to return to Projects. At 600 CSS pixels and wider, the sidebar and chat controls stay visible.

Live helpers appear under their parent chats. Use the linked squares to see past helpers and the project menu to switch between active and archived chats. Pull down to refresh on touchscreens. Tap Search to filter projects and chats by name. Tap it again to clear and close search. Choose **Settings** below the project list to switch between **Light** and **Dark** on this device or **Disconnect**.

## Install on your device

Tap **Install Wavefunction** at the bottom of **Projects**. Use the browser’s install prompt when offered. On iPhone and iPad, open **Share → Add to Home Screen** in Safari, keep **Open as Web App** on and tap **Add**. Dismiss the banner with **×** to hide it for this session.

Launch Wavefunction from its icon. If the app has separate storage from the browser, choose **Add a device** on your computer, then **Scan QR code** in the app. Camera frames are decoded on the device. Choose **Remember this device** for later access and confirm the digits. One-time sessions stay with the original tab. The installed app needs an internet connection and a running desktop. The service worker provides an offline retry page and does not cache chats or pairing data.

## Reconnect and manage devices

- Switching apps during **Connect once** keeps your chat and draft in the same tab. It reconnects after a brief interruption and refreshes the chat without resending your last action. Check the chat before retrying an interrupted message. **Disconnect**, reloading, closing the tab or the phone discarding it requires another scan.
- For a remembered device, **Settings → Disconnect** locks the connection and keeps the pairing. Tap **Sign in with passkey** to return. Each time you open or use Remote, your remembered session lasts another 24 hours. Background checks do not extend it. You can reopen the app or recover from a lost connection during that window without using your passkey. After 24 hours of inactivity or after you turn Remote Control off, sign in with your passkey. Unsent text stays in memory in the same tab during this recovery. Explicitly disconnecting clears drafts.
- Click **Add a device** again for a separate QR code. Use the **•••** menu beside a paired device to rename it, change its appearance or remove it. If a device was previously restricted, click **Enable control** on the desktop to let it send messages and control eligible tasks.
- Turning **Remote Control** off disconnects everyone and cancels any pending invitation. Turn it back on to let remembered devices reconnect without scanning. You can remove saved devices while access is off. If the desktop reports a save failure, live access stops but the old setting may return on restart. Fix the storage issue and save the change before restarting.
- **Settings → Remote Control → ••• → Remove device** on the desktop stops future access. It cannot erase information already seen or stop tasks already started. **Forget this desktop** removes the local browser pairing only.

## Work from your device

Open the composer to choose a model enabled on the computer, switch between **Plan**, **Code** and **Full access**, or attach files. Model and mode changes apply to that chat while idle. Send up to eight files totaling 20 MiB per message. The computer keeps any unsent attachments in its own draft.

The same desktop engine runs messages from either client. **Plan** permits inspection and research. **Code** uses the desktop sandbox and approval rules. **Full access** can run commands outside the sandbox without asking, including when the message came from a phone. Irreversible commands still require approval. Tools such as Computer Use, web search and connectors depend on the chat mode and desktop setup. Normal model usage and costs apply. To continue an archived conversation, restore it first. Direct follow-ups to helpers go through their parent chat.

Review each pending action in the chat, including requests from helpers. **Approve** applies to the whole card. **Decline** rejects it. Approving or raising access requires a fresh passkey check. In a one-time session the first such action can prompt you to create a passkey. The computer forgets that key when the session ends, even if your password manager retains it. You can decline or answer questions without this check.

In Settings, choose alerts for approvals, questions, completed tasks and failures. Tap an alert to open its chat while connected. Notification and sound support depend on the browser and device. A suspended app catches up if the same session resumes. Connector sign-in and private Computer Use takeover still happen on the computer.

Remote opens the latest three turns, plus an active task if needed. Scroll in either direction to load nearby messages automatically. Remote frees distant pages and keeps their place in the chat. The full conversation stays on your computer. Each page keeps replies intact, including a reply still streaming when you send a follow-up. The encrypted response limit is 16 MiB per page. Older clients show up to 16 messages from the latest six turns.

Remote shows up to 100 changed paths. If a chat changes folder, project or mode, refresh it before sending a new request. Each desktop supports up to eight paired devices, each with one active session. One-time access ends after five minutes without interaction or 30 minutes total. If the desktop or relay restarts, connections drop. A remembered device can resume an active session after either restart.

The web app and the [native iPhone and iPad app](../ios/README.md) can request sent attachments, generated images and files linked in replies. This requires a workspace-wide pairing with control. The desktop offers up to 64 local files and eight web images from recent turns. It fetches linked web images from public hosts on demand. Local links must stay inside the task's granted chat folder. The latest Computer Use screen is available as a preview only. It opens while the task runs and collapses when the task finishes. Tap an artifact to preview, download or share it where supported. The browser displays diagrams and static HTML in an isolated frame. Scripts in attachments and external requests from previews are disabled. The web app assembles downloads in memory and limits them to 25 MiB each. It keeps up to six recent originals (48 MiB total) while you read the chat. Refresh the chat to clear them. Files you save on the phone remain there after disconnection.

## Trust and protocol

- The [desktop](../backend/src/wavefunction/remote.py) opens outbound WebSockets. It never exposes the local API, forwards arbitrary HTTP requests or gives a browser its desktop token. Pairing requires desktop authorization and is disabled with development authentication bypass.
- The [relay](../relay/server.mjs) matches a listener to one browser using a random route. A browser only knows the hash of the listener token. The relay holds live routes in one process. It can observe IPs, route identifiers, timing and sizes, and can interrupt connections. Its application code does not store messages. Hosting infrastructure can log requests and connection metadata.
- The QR fragment holds the route, the desktop certificate pin and a random 256-bit invitation secret. The browser removes the fragment from its address bar. Treat scanner history and any screenshot as sensitive. Confirmation consumes the invitation. The desktop rotates the route and secret for both modes and sends them over the encrypted channel. One-time credentials live only in desktop and tab memory. The same tab can prove possession on a fresh channel for up to five minutes after a drop, within the original session deadline.
- Inside WSS, [Go's browser TLS client](../remote/channel/main.go) authenticates the exact desktop certificate using the QR pin. The [desktop](../backend/src/wavefunction/remote_channel.py) and client require TLS 1.3, hybrid X25519MLKEM768 key agreement and AES-256-GCM. Both prove knowledge of the secret with distinct HMAC-SHA256 proofs bound to the TLS exporter. Only a fresh QR invitation with desktop confirmation permits a one-time connection. Remembered devices require user verification with a fresh WebAuthn challenge at registration and sign-in. During the next 24 hours of activity, a separate device-specific session key can answer a fresh HMAC-SHA256 challenge inside the authenticated channel. The desktop checks expiry before resuming or extending access. This proof cannot approve an action or raise access. The desktop checks origin, relying party, credential and signature. The hybrid key exchange addresses recorded traffic. The certificate and passkey signatures use conventional cryptography. This implementation has not had an independent security audit.
- For a remembered device, IndexedDB holds non-exportable pairing and session keys, route and pin for one desktop per browser profile. Desktop keys and grants live in the owner-only file `remote-pairings.json` in the private app data folder. They have no additional encryption at rest. Protect the computer, its backups, browser profile and passkey.
- Trust in the code served by the web host is essential. A malicious web deployment, extension or compromised endpoint could read displayed data and act with the unlocked browser's permissions. End-to-end encryption protects the relay path. It cannot prevent misuse of authorized access. Keep the client free of third-party scripts and restrict who can deploy.
- [Allowed actions](../backend/src/wavefunction/remote_actions.py) recheck the captured scope and task identity on the desktop. Each approval challenge is single-use, lasts up to 60 seconds and is bound to the connection, chat, task, exact pause and decision. A session has ordered requests and no automatic resubmission of mutations. If the connection drops, the browser cannot know whether the last request completed.

## Production and preview

The desktop defaults to `https://remote.wavefunction.si` and `wss://relay.wavefunction.si/v1`. The production Vercel project builds from `main` when the [client or its shared dependencies](../remote/ignore-build.sh) change. [Render](../render.yaml) runs one relay instance and deploys changes under `relay/` after checks pass. The free preview relay is separate and can take time to wake up.

After a deployment check the relay’s `/health` endpoint and run the hosted test below. If pairing fails, pause the desktop release. Restore the last compatible client and relay deployments together, then verify pairing, reconnect and revocation again. Keep both hostnames stable so remembered devices can reconnect.

## Deploy a separate instance

Use a dedicated HTTPS origin. For the Vercel project, set the root directory to `remote`, enable inclusion of files outside the root so the build can use the shared `frontend` components and `src-tauri/icons` assets, use the included `vercel.json` and set `WAVEFUNCTION_REMOTE_RELAY` to the full `wss://…/v1` endpoint. The build downloads a checksum-pinned Go toolchain on Vercel and uses the iOS build script to verify and bundle the offline Mermaid renderer. Build locally with Go 1.27.5 and Node 22 or newer using `npm --prefix frontend ci` followed by `sh remote/build.sh` with the relay variable set. Serve the generated `remote/dist` over HTTPS with WebAssembly MIME support and the provided security headers.

On Render create one Node web service rooted at `relay`. Use `npm ci --omit=dev` and `npm start`, with health check `/health`. Set `REMOTE_ORIGIN` to the exact HTTPS client origin without a trailing slash. Use a single instance because routing is in memory. No disk or database is needed. A restart drops connections and the desktop retries with backoff.

Set the desktop engine's `WAVEFUNCTION_REMOTE_ORIGIN` and `WAVEFUNCTION_REMOTE_RELAY` to the matching URLs before starting it. A different origin or relay requires fresh pairings. No remote connection is opened until you pair or already have saved devices.

## Verify

Run from the repository root after `npm run setup`. The relay test and the command with `--local` run on loopback. The local test writes a development build to `remote/dist`, so rebuild before deploying it. The last command explicitly exercises the configured hosted services with a temporary authenticated fixture and a virtual passkey in installed Chrome. It checks both connection choices, project visibility, a responsive sidebar, standalone pairing with a synthetic camera frame, a frozen one-time tab, a lost message acknowledgement, passkey reconnection, an answer and a file edit against disk and the Git diff, then revokes the open connection. It never opens the installed desktop's data folder.

```sh
npm --prefix relay ci
npm --prefix relay test
npm run check
uv run --no-sync --project backend --with playwright --with zxing-cpp python scripts/verify-remote.py --local
uv run --no-sync --project backend --with playwright --with zxing-cpp python scripts/verify-remote.py
```
