//! The menu bar icon, or the tray icon on Linux: its menu lists the chats running now and those to
//! check, and it shows an exclamation mark while a chat has open Sensor findings. The engine sends
//! each state with the notifications long poll; choosing a chat opens it as a notification click
//! does. Linux trays show only a menu, so the icon opens the menu on both systems.

use std::sync::Mutex;

use serde::Deserialize;
use tauri::image::Image;
use tauri::menu::{IsMenuItem, MenuBuilder, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Wry};

/// What the engine reports, or none while the icon is turned off.
#[derive(Deserialize, PartialEq)]
pub struct State {
    running: Vec<Chat>,
    unchecked: Vec<Chat>,
    findings: bool,
}

#[derive(Deserialize, PartialEq)]
struct Chat {
    thread_id: String,
    title: String,
    findings: bool,
}

const TRAY: &str = "wavefunction";
const OPEN: &str = "open";
const QUIT: &str = "quit";
const CHAT: &str = "chat:";
/// How much of a chat's title a menu item shows.
const TITLE_CHARS: usize = 48;

/// The state on screen, so an unchanged one is not drawn again.
static SHOWN: Mutex<Option<State>> = Mutex::new(None);

/// Show the icon for this state, or remove it when the state is none.
pub fn show(app: &AppHandle, state: Option<State>) {
    let mut shown = SHOWN.lock().unwrap();
    if *shown == state {
        return;
    }
    let drawn = match &state {
        None => remove(app),
        Some(state) if platform::supported() => draw(app, state),
        Some(_) => Ok(()),
    };
    match drawn {
        Ok(()) => *shown = state,
        Err(error) => eprintln!("[tray] {error}"),
    }
}

/// Tauri builds and changes the icon on the main thread, but a removed icon is dropped on the
/// thread that removes it, and AppKit stops the app when a status item goes away off the main
/// thread. `show` runs on the notifications poll's thread, so the removal moves to the main one.
fn remove(app: &AppHandle) -> tauri::Result<()> {
    let handle = app.clone();
    app.run_on_main_thread(move || {
        handle.remove_tray_by_id(TRAY);
    })
}

fn draw(app: &AppHandle, state: &State) -> tauri::Result<()> {
    let menu = menu(app, state)?;
    let icon = platform::icon(state.findings);
    if let Some(tray) = app.tray_by_id(TRAY) {
        tray.set_menu(Some(menu))?;
        return tray.set_icon_with_as_template(Some(icon), platform::TEMPLATE);
    }
    TrayIconBuilder::with_id(TRAY)
        .icon(icon)
        .icon_as_template(platform::TEMPLATE)
        .tooltip("Wavefunction")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| chosen(app, event.id().as_ref()))
        .build(app)?;
    Ok(())
}

fn menu(app: &AppHandle, state: &State) -> tauri::Result<tauri::menu::Menu<Wry>> {
    let mut items: Vec<Box<dyn IsMenuItem<Wry>>> = Vec::new();
    for (heading, chats) in [("Running", &state.running), ("Unchecked", &state.unchecked)] {
        if chats.is_empty() {
            continue;
        }
        items.push(Box::new(MenuItem::new(app, heading, false, None::<&str>)?));
        for chat in chats {
            let id = format!("{CHAT}{}", chat.thread_id);
            items.push(Box::new(MenuItem::with_id(
                app,
                id,
                label(chat),
                true,
                None::<&str>,
            )?));
        }
    }
    if items.is_empty() {
        items.push(Box::new(MenuItem::new(
            app,
            "No running or unchecked chats",
            false,
            None::<&str>,
        )?));
    }
    items.push(Box::new(PredefinedMenuItem::separator(app)?));
    items.push(Box::new(MenuItem::with_id(
        app,
        OPEN,
        "Open Wavefunction",
        true,
        None::<&str>,
    )?));
    items.push(Box::new(MenuItem::with_id(
        app,
        QUIT,
        "Quit Wavefunction",
        true,
        None::<&str>,
    )?));
    let items: Vec<&dyn IsMenuItem<Wry>> = items.iter().map(|item| item.as_ref()).collect();
    MenuBuilder::new(app).items(&items).build()
}

/// A chat's menu text: its title, shortened, marked when Sensor has open findings. Menus read `&`
/// as the mark of a keyboard shortcut, so a title's own is doubled.
fn label(chat: &Chat) -> String {
    let mut title: String = chat.title.split_whitespace().collect::<Vec<_>>().join(" ");
    if title.chars().count() > TITLE_CHARS {
        title = title
            .chars()
            .take(TITLE_CHARS - 1)
            .collect::<String>()
            .trim_end()
            .to_owned()
            + "…";
    }
    let title = title.replace('&', "&&");
    if chat.findings {
        format!("⚠ {title}")
    } else {
        title
    }
}

fn chosen(app: &AppHandle, id: &str) {
    match id {
        OPEN => crate::notifications::open(app, None),
        QUIT => crate::quit::request(app, false),
        _ => {
            if let Some(thread) = id.strip_prefix(CHAT) {
                crate::notifications::open(app, Some(thread));
            }
        }
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use super::Image;

    /// A template image: black on clear, which the menu bar tints for light and dark.
    pub const TEMPLATE: bool = true;

    pub fn supported() -> bool {
        true
    }

    pub fn icon(alert: bool) -> Image<'static> {
        if alert {
            tauri::include_image!("icons/tray/macos-alert.png")
        } else {
            tauri::include_image!("icons/tray/macos.png")
        }
    }
}

#[cfg(target_os = "linux")]
mod platform {
    use super::Image;
    use std::ffi::CString;
    use std::sync::OnceLock;

    /// The app's own icon, which reads on light and dark panels alike.
    pub const TEMPLATE: bool = false;

    /// Whether the AppIndicator library the tray needs is installed. Tauri's tray panics, taking
    /// the app with it, when it can't load one; these are the names it tries.
    pub fn supported() -> bool {
        static FOUND: OnceLock<bool> = OnceLock::new();
        *FOUND.get_or_init(|| {
            let found = [
                "libayatana-appindicator3.so.1",
                "libappindicator3.so.1",
                "libayatana-appindicator3.so",
                "libappindicator3.so",
            ]
            .iter()
            .any(|name| {
                let name = CString::new(*name).expect("library names have no NUL");
                // Safety: loads a system library by name; the handle stays open for the tray.
                !unsafe { libc::dlopen(name.as_ptr(), libc::RTLD_LAZY) }.is_null()
            });
            if !found {
                eprintln!("[tray] no AppIndicator library; the tray icon is off");
            }
            found
        })
    }

    pub fn icon(alert: bool) -> Image<'static> {
        if alert {
            tauri::include_image!("icons/tray/linux-alert.png")
        } else {
            tauri::include_image!("icons/tray/linux.png")
        }
    }
}
