# Wavefunction desktop shell (src-tauri)

Tauri v2 in Rust, plus one Objective-C file for notifications. Read the root [AGENTS.md](../AGENTS.md) first.

## Where things are

| Area | Files |
|---|---|
| Startup, window, starting and supervising the engine | `src/lib.rs` |
| Quit and restart, with the active-work check | `src/quit.rs` |
| Notifications (long poll to the engine): macOS through `notifications.m`, Linux over D-Bus with zbus | `src/notifications.rs`, `src/notifications.m`, `build.rs` |
| Menu bar and tray icon, drawn from each answer of that poll | `src/tray.rs`, `icons/tray/` |
| Configuration and bundled resources | `tauri.conf.json` (`tauri.linux.conf.json` replaces the window and bundle targets on Linux), `Cargo.toml` |

## Checking a change

- `npm run check` runs clippy and the Rust tests when this folder changed.
- They compile against the bundled engine's folder but never run it. Without a built engine, an empty folder stands in: `mkdir -p backend/dist/wavefunction-backend`. `npm run check` creates it.
- Behavior in the real app (quit dialog, notifications, Keychain, signing) needs a build: use [rebuild-wavefunction](../.agents/skills/rebuild-wavefunction/SKILL.md) when asked to rebuild.

## Rules here

- Never print the engine's process arguments: they hold a session token.
- `npm run desktop:dev` and the installed app share the owner's data folder (`app.harness.coding`). Set `WAVEFUNCTION_DEV_DATA_DIR` to a scratch folder to keep `desktop:dev` off it.
- Keep the `app.harness.coding` identity and the signing setup as they are.
- Distinguish a successful build from a verified launch.
- Linux sends every notification over one D-Bus connection kept for the app's life: GNOME removes all of an app's notifications when the connection that sent its first one closes, which rules out notify-rust (a connection per notification). A server replaces only an id it issued, so Linux keeps each chat's last one.
- Per-platform code (`#[cfg(target_os)]`) goes in a module made for it, like `notifications.rs`; `lib.rs` keeps no more than it has ([macOS and Linux](../docs/ARCHITECTURE.md#macos-and-linux)).
- Tauri's Linux tray panics, taking the app down, when no AppIndicator library loads, so `tray.rs` checks for one first. Menu text reads `&` as a shortcut mark: a chat title's own is doubled. Tauri builds and changes a tray icon on the main thread but drops a removed one on the caller's, and macOS stops the app when a status item goes away off the main thread, so remove it inside `run_on_main_thread`.
- The Linux main window is `"create": false` in `tauri.linux.conf.json`, and `setup` builds it from that config with `enable_clipboard_access()`: WebKitGTK refuses the page's clipboard reads otherwise, and no config key turns them on. Change its settings in the config.
