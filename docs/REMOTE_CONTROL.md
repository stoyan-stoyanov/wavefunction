# Remote Control (experimental)

Remote Control pairs one browser profile with a running Wavefunction desktop. The computer must stay awake and online. No Wavefunction account or hosted database is required. This preview requires a desktop built from this branch. Use a disposable project while evaluating it.

## Pair a browser

1. In **Settings → Remote Control**, name the browser and select up to 30 chats with folders. Archived chats, helpers and Full Access chats are unavailable.
2. Leave **Allow control** off for viewing. A viewer can read recent messages, visible Open Bot Police findings and Git changes **across the entire checkout**, including changes from other chats. Check for sensitive content before sharing.
3. Choose **Pair browser**. Scan the QR code with a trusted phone and create a passkey in a current browser. Check that the address is the one shown on the desktop. Keep the code private. It expires after two minutes.
4. Compare the six digits on both screens. Only click **Codes match** on the desktop if they match. Choose **Connect**, then unlock using your device. Bookmark the page after pairing.
5. Return to the [test client](https://wavefunction-remote.vercel.app) in the same browser profile. Use **Lock** when finished. **Revoke** on the desktop stops access for that browser. It cannot erase information someone already saw or stop tasks already started. Stop those separately. **Forget this desktop** removes the browser's local pairing. Revoke it on the desktop as well.

Control permits sending messages, stopping the current task and steering or answering questions on tasks started remotely. The desktop runs them with the chat's model and existing history. Normal model-provider usage and costs apply. Remote tasks have a restricted set of file tools. Code mode allows edits within the folder's existing permissions. Plan mode permits inspection. Commands, external connectors, computer control, helper creation and permission approvals stay on the desktop. Review edits before executing code.

The remote view shows up to 16 recent messages from the latest six turns, plus an active task when needed, and up to 100 changed paths. Refresh after reconnecting before repeating an action. Folder, project, mode, permissions or conversation changes can make a chat unavailable. Revoke and pair again to share a changed scope. Each desktop supports up to eight paired browsers, each with one active session. The browser locks after five minutes without interaction. Inactive connections can close earlier, and a session lasts at most 30 minutes. The [free Render service](https://render.com/docs/free#spinning-down-on-idle) can take time to wake up.

## Trust and protocol

- The [desktop](../backend/src/wavefunction/remote.py) opens outbound WebSockets. It never exposes the local API, forwards arbitrary HTTP requests or gives a browser its desktop token. Pairing requires desktop authorization and is disabled with development authentication bypass.
- The [relay](../relay/server.mjs) matches a listener to one browser using a random route. A browser only knows the hash of the listener token. The relay holds live routes in one process. It can observe IPs, route identifiers, timing and sizes, and can interrupt connections. Its application code does not store messages. Hosting infrastructure can log requests and connection metadata.
- The QR fragment holds the route, the desktop certificate pin and a random 256-bit invitation secret. The browser removes the fragment from its address bar. Treat scanner history and any screenshot as sensitive. On confirmation the desktop rotates both route and secret before normal use.
- Inside WSS, [Go's browser TLS client](../remote/channel/main.go) authenticates the exact desktop certificate using the QR pin. The [desktop](../backend/src/wavefunction/remote_channel.py) and client require TLS 1.3, hybrid X25519MLKEM768 key agreement and AES-256-GCM. Both prove knowledge of the secret with distinct HMAC-SHA256 proofs bound to the TLS exporter. A fresh WebAuthn challenge requires user verification for each unlock. The desktop checks origin, relying party, credential and signature. The hybrid key exchange addresses recorded traffic. The certificate and passkey signatures use conventional cryptography. This implementation has not had an independent security audit.
- IndexedDB holds a non-exportable HMAC key, route and pin for one desktop per browser profile. Desktop keys and grants live in the owner-only file `remote-pairings.json` in the private app data folder. They have no additional encryption at rest. Protect the computer, its backups, browser profile and passkey.
- Trust in the code served by the web host is essential. A malicious web deployment, extension or compromised endpoint could read displayed data and act with the unlocked browser's permissions. End-to-end encryption protects the relay path. It cannot prevent misuse of authorized access. Keep the client free of third-party scripts and restrict who can deploy.
- [Allowed actions](../backend/src/wavefunction/remote_actions.py) recheck the captured scope and task identity on the desktop. A session has ordered requests and no automatic resubmission of mutations. If the connection drops, the browser cannot know whether the last request completed.

## Deploy a separate instance

Use a dedicated HTTPS origin. For the Vercel project, set the root directory to `remote`, use the included `vercel.json` and set `WAVEFUNCTION_REMOTE_RELAY` to the full `wss://…/v1` endpoint. The build downloads a checksum-pinned Go toolchain on Vercel. Build locally with Go 1.27.5 and Node 22 or newer using `sh remote/build.sh` with the relay variable set. Serve the generated `remote/dist` over HTTPS with WebAssembly MIME support and the provided security headers.

On Render create one Node web service rooted at `relay`. Use `npm ci --omit=dev` and `npm start`, with health check `/health`. Set `REMOTE_ORIGIN` to the exact HTTPS client origin without a trailing slash. Use a single instance because routing is in memory. No disk or database is needed. A restart drops connections and the desktop retries with backoff.

Set the desktop engine's `WAVEFUNCTION_REMOTE_ORIGIN` and `WAVEFUNCTION_REMOTE_RELAY` to the matching URLs before starting it. A different origin or relay requires fresh pairings. The defaults point at the test services. No remote connection is opened until you pair or already have saved devices.

## Verify

Run from the repository root after `npm run setup`. The relay test stays on loopback. The last command explicitly exercises the configured hosted services with a temporary authenticated fixture and a virtual passkey in installed Chrome. It uses synthetic chats, verifies an answer and a file edit against disk and the Git diff, then revokes the open connection. It never opens the installed desktop's data folder.

```sh
npm --prefix relay ci
npm --prefix relay test
npm run check
uv run --no-sync --project backend --with playwright --with zxing-cpp python scripts/verify-remote.py
```
