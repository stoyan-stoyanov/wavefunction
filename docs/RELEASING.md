# Releasing Wavefunction

A version tag builds a signed, notarized app on GitHub Actions and opens a **draft** release. Publishing the draft ships it: the website's download button (`releases/latest`) and every installed app's update check read the latest published release.

## Before a release

Check the commit you will tag, on `main`. Every check below uses synthetic data in a throwaway folder and cleans up after itself; none of them touches your own app data.

| Check | How | What it proves |
|---|---|---|
| Checks | The commit's **Checks** run on GitHub passed. Every push to `main` runs all of it. | Tests, types and lint for the engine, interface and desktop shell, on Linux and macOS, including the tests that run real deletion commands. Its `macos-app` job also builds the Mac app as a release does, checks the bundled engine with a scripted model and the bundle against `src-tauri/macos-bundle.txt`, and launches the app: the bundled tools, and data surviving a restart |
| Linux, from scratch | `gh workflow run linux-from-scratch.yml --ref main`, then check that its run passed | README's Linux build on bare Ubuntu 24.04, x86-64 and arm64, and in the built app: the sandbox and its AppArmor message, notifications, terminal copy and paste, F11, Ctrl+Q, the AppImage updating itself, and computer use |
| Each capability, with a real model | `npm run setup`, then `uv run --no-sync --project backend python scripts/verify-harness-live.py --auth-file ~/.codex/auth.json` | A conversation's memory, coding, web search and page reading, uploaded documents, computer use, helpers, the approval card for a command that can't be undone, and Sensor reviewing while the agent works |

About the real-model check:

- Each scenario plants a random code that the model can only report if the tool really worked, then prints a pass/fail table. The check exits 1 unless every scenario passed.
- `--auth-file` takes a current ChatGPT sign-in, such as the Codex CLI's `~/.codex/auth.json` (run `codex login` if it has expired).
- To use an API key instead, pass all three:
  - `--provider`: `openrouter`, `vercel`, `anthropic`, `gemini` or `openai`;
  - `--key-file`: the app's own key file, `~/Library/Application Support/app.harness.coding/Agent/.wavefunction.env`;
  - `--model`: a model that reads images, which computer use needs.
- Neither file is ever refreshed or written.
- Web search uses the provider's own search for a ChatGPT sign-in, OpenRouter, the Vercel AI Gateway, Anthropic and Gemini.
- OpenAI's own API and other OpenAI-compatible servers search only with a saved Tavily key. Without one, the search half of the `web` scenario reports `skipped`, so run the check through one of the first five at least once per release.
- Computer use needs Docker running and the computer image built under **Settings › Computer use**. Without them that scenario reports `skipped`, and the check fails.
- `--only web,documents` reruns just the named scenarios. `--max-requests` (default 120) stops the run after that many model requests.
- If the release changes code for a particular provider, also run the check with that provider.

For a release that changes Remote Control, follow the [deployment checks](#remote-control-deployments) before tagging and [test the signed app](#verify-remote-control-in-the-draft) before publishing.

## Release

1. Choose the version (see [the changelog](#the-changelog)), set it everywhere it is recorded, then commit and merge it:

   ```sh
   node scripts/version.mjs 0.2.0
   ```

   It also dates the `Unreleased` section of [CHANGELOG.md](../CHANGELOG.md) as `0.2.0` and starts a fresh one, and refuses when `Unreleased` is empty. Read the section over in this pull request: it is what users will see.

2. Tag the merged commit on `main` and push the tag:

   ```sh
   git tag v0.2.0 && git push origin v0.2.0
   ```

3. The [Release workflow](../.github/workflows/release.yml) checks that the tag matches the app version and that the changelog has notes for it, then builds the backend and app. It signs every binary with Developer ID under the hardened runtime, notarizes and staples, and drafts a release containing:
   - `Wavefunction-<version>-macos-arm64.dmg` and `.zip`, to download
   - `Wavefunction-<version>-macos-arm64.app.tar.gz` and its `.sig`, which installed apps update from
   - `latest.json`, the update manifest, with the release's changelog section as its notes
   - `Wavefunction-<version>-macos-arm64-notices-and-sources.zip`: the third-party notices, also inside the app under `Contents/Resources/legal`, and the source archives of the bundled Python and Rust dependencies
   - `SHA256SUMS`, for the files to download and the notices; not `latest.json`, which `attach-linux` replaces
   The draft's description is the same changelog section.

   A separate `linux` job builds the experimental x86-64 downloads on Ubuntu 22.04, unsigned except for the AppImage's updater signature, made with the same updater key. Once both it and the Mac build pass, `attach-linux` adds them to the draft:
   - `Wavefunction-<version>-linux-x86_64.AppImage` and `.deb`
   - `Wavefunction-<version>-linux-x86_64.AppImage.sig`, which installed AppImages check the update against
   - `Wavefunction-<version>-linux-x86_64-notices-and-sources.zip`: the same notices for the Linux build, also inside both packages under `/usr/lib/Wavefunction/legal`, plus the bundled WebKitGTK, GTK, GLib and OpenSSL with their Ubuntu source packages
   - `SHA256SUMS-linux`, separate from `SHA256SUMS`

   It then downloads the draft's `latest.json`, adds a `linux-x86_64` entry for the AppImage, and uploads it again in place of the Mac build's. The job fails, keeping the Mac build's file, unless the `darwin-aarch64` entry and everything else in the file read back unchanged.

   A Linux failure leaves the Mac draft as it is. Re-run the failed jobs to retry it without rebuilding the Mac app, or publish without Linux files; installed AppImages then report that the update has no Linux download and stay on their version.
4. Review the draft. Quit Wavefunction, open the draft's DMG and run the app from the disk image, so the installed copy stays on the previous version for step 5. Use it for a few minutes: send a message, attach a document, and check that **Settings › About** shows the new version. Quit it. Wait for `attach-linux` if you want the Linux files in the release: it replaces `latest.json`, so publishing before it finishes can leave the published release without one for a moment. Then publish it.
5. Open your installed copy, still the previous version. Shortly after launch, it should offer the update in **Settings › About**, with this release's notes, and install it. No local check can cover this step.

### Remote Control deployments

The desktop tag starts the signed builds. The [web client and relay](REMOTE_CONTROL.md#production-and-preview) deploy independently from `main`.

1. After merging, check the GitHub **Checks** run. Changes to the web client or relay run the browser and WebAssembly build, relay tests and dependency audit. The build checks that the Apple association includes the iOS app's team and bundle ID.
2. For [web changes](../remote/ignore-build.sh), wait for Vercel’s `wavefunction-remote-production` deployment of the merged commit to serve `remote.wavefunction.si`. Vercel can skip unrelated commits. A changed iOS association file needs a web deployment.
3. For changes under `relay/`, wait for the production [Render service](../render.yaml) to deploy after checks pass. Review Blueprint changes separately. Leave an unchanged relay running to preserve sessions. Keep the free preview relay separate.
4. Before tagging, run `bash scripts/verify-remote-production.sh` and the [hosted Remote test](REMOTE_CONTROL.md#verify) with a temporary workspace. The **Release** workflow repeats the endpoint checks in a read-only job. If the client, relay or association check fails, pause publication, fix or roll back the affected deployment and rerun the failed job. A green endpoint check alone cannot confirm a physical iPhone can use its passkey.

### Verify Remote Control in the draft

Before publishing, mount the draft DMG and run this from the repo root with the mounted app’s engine. Adjust the volume path if needed.

```sh
uv run --no-sync --project backend --with playwright --with zxing-cpp python scripts/verify-remote.py --backend "/Volumes/Wavefunction/Wavefunction.app/Contents/Resources/backend/wavefunction-backend"
```

This uses a temporary data folder and a simulated camera in an isolated Chrome profile. It pairs through the production relay, checks the matching code and opens Projects. The packaged engine can have different TLS roots from the development interpreter.

## The changelog

[CHANGELOG.md](../CHANGELOG.md) is written for people who use the app, not for reviewers. A pull request that changes what users see or can do adds one line under `## Unreleased`, in the group that fits (`Added`, `Changed`, `Fixed`, `Removed` or `Security`), ending with a link to the pull request, and for a change from someone outside the project, their GitHub username, such as `([#91](…), thanks @username)`. Say what changed for the user, not what changed in the code. Tests, refactors, CI, docs, dependency updates and website changes get no line.

A release's section becomes its GitHub release notes and the notes **Settings › About** shows next to **Install and restart**.

Before 1.0, a release that adds or changes behaviour raises the minor version (0.2.0); one with only fixes raises the patch (0.1.2).

## Updates

The app checks `https://github.com/stoyan-stoyanov/wavefunction/releases/latest/download/latest.json` shortly after launch and every six hours, but only in the packaged app, not in development builds. When a newer version is published, **Update to x.y.z** appears above Settings, and **Settings › About** offers **Install and restart** with the release's notes.

On Linux only the AppImage checks: it downloads the release's AppImage and writes it over its own file. The `.deb` and builds from source say in **Settings › About** how to update them instead.

The download is verified against the updater public key in `src-tauri/tauri.conf.json`, then replaces the app. The restart goes through the same check as quitting: it asks first when tasks are running, and stops the engine before the new version starts. Declining applies the update on the next launch.

Releases must be on a public repository for the download link and update check to work.

## Signing material (GitHub secrets)

| Secret | What it is |
|---|---|
| `APPLE_CERTIFICATE` | The Developer ID Application certificate exported as `.p12`, base64-encoded (`base64 -i cert.p12 \| pbcopy`) |
| `APPLE_CERTIFICATE_PASSWORD` | The password chosen when exporting the `.p12` |
| `APPLE_API_KEY` | Contents of the App Store Connect API key `.p8` (Developer role), used for notarization |
| `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` | That key's Key ID and the account's Issuer ID |
| `TAURI_SIGNING_PRIVATE_KEY` | Contents of the updater private key |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Its password; empty for the current key |

Two kinds of signing are involved:

- **Apple signing** lets macOS open the app. Changing the Developer ID certificate, for example from an individual to an organization membership with the same Team ID, only means replacing the first two secrets. Do not revoke an old certificate: apps already signed with it would stop opening.
- **The updater key** proves an update came from this project. It is kept outside the repository, in `~/.tauri/wavefunction-updater.key`, and must be backed up. **If it is lost, installed apps can never update again.** Its public half is in `tauri.conf.json`.

## Locally

### A release build on this Mac

`npm run release:local` runs the Release workflow's steps here instead of on GitHub Actions: dependencies installed from the lockfiles, backend, app, notices collected afresh, Developer ID signing, notarization and stapling, then a Gatekeeper check of the DMG. The files land in `dist/release`, the same set the workflow drafts. Nothing is tagged, pushed or uploaded, so no Actions minutes are used; upload them to a release yourself if it should ship.

It signs with the Developer ID Application identity in your keychains; with more than one, set `APPLE_SIGNING_IDENTITY` to choose. The first time, macOS may ask to let `codesign` use that key: choose **Always Allow**. The rest comes from `~/.config/wavefunction/release.env`, which names files and ids rather than holding keys:

```sh
APPLE_API_KEY_PATH=~/path/to/AuthKey_XXXXXXXXXX.p8
APPLE_API_ISSUER=<Issuer ID from App Store Connect, Users and Access, Integrations>
# Optional: APPLE_API_KEY_ID (default: from the .p8 file name),
# TAURI_SIGNING_PRIVATE_KEY_PATH (default: ~/.tauri/wavefunction-updater.key), APPLE_SIGNING_IDENTITY.
```

Environment variables of the same names win over the file. To check the result before installing or sending it:

```sh
backend/.venv/bin/python scripts/verify-release.py dist/release
```

It checks the checksums, that Gatekeeper accepts the DMG and the app inside it as notarized with valid staples, `syspolicy_check`, the bundled notices, the app's identifier and version, and the updater signature and `latest.json`. The [release-wavefunction-dmg](../.agents/skills/release-wavefunction-dmg/SKILL.md) skill describes the whole hand-over for an agent.

### Checking the packaging

`npm run desktop:build` remains the everyday local build, which is signed ad hoc. To check the release packaging without Apple credentials:

```sh
npm run sidecar:build
./frontend/node_modules/.bin/tauri build --ci --bundles app --config src-tauri/tauri.conf.json
APPLE_SIGNING_IDENTITY=- TAURI_SIGNING_PRIVATE_KEY_PATH=~/.tauri/wavefunction-updater.key node scripts/release-desktop.mjs
```

This signs ad hoc under the same hardened runtime and writes the release files to `dist/release`, without notarization. To include the notices as a release does, run `backend/.venv/bin/python scripts/release-notices.py` before the last command. The Python engine needs the entitlements in `src-tauri/backend.entitlements` under the hardened runtime.
