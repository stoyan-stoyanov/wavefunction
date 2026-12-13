import { useEffect, useState } from "react";
import { ArrowLeft, Lock, LogOut, Moon, Sun } from "lucide-react";
import type { Session } from "./workspace";

const system = window.matchMedia("(prefers-color-scheme: dark)");
const key = "wavefunction.remote.theme";
let preference: string | null = null;
try {
  preference = localStorage.getItem(key);
} catch {
  // A one-time connection can work with browser storage disabled.
}

function applyTheme() {
  const dark = preference === "dark" || (preference !== "light" && system.matches);
  document.documentElement.classList.toggle("dark", dark);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#171719" : "#f2f2f4");
  return dark;
}
applyTheme();
system.addEventListener("change", applyTheme);

type Props = Pick<Session, "once" | "exit"> & {
  back: () => void;
  alerts: boolean;
  setAlerts: (value: boolean) => void;
};

export function RemoteSettings({ back, once, exit, alerts, setAlerts }: Props) {
  const [permission, setPermission] = useState(() =>
    "Notification" in window ? Notification.permission : "denied",
  );
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  useEffect(() => {
    const update = () => setDark(document.documentElement.classList.contains("dark"));
    system.addEventListener("change", update);
    return () => system.removeEventListener("change", update);
  }, []);
  function choose(theme: "light" | "dark") {
    preference = theme;
    setDark(applyTheme());
    try {
      localStorage.setItem(key, theme);
    } catch {
      // Keep the selection in memory for this tab.
    }
  }
  return (
    <section className="remote-settings" aria-label="Settings">
      <nav>
        <button autoFocus className="icon-button" aria-label="Back from settings" onClick={back}>
          <ArrowLeft size={19} />
        </button>
        <h1>Settings</h1>
      </nav>
      <div className="settings-content">
        <h2>Appearance</h2>
        <div className="setting-row">
          <span>Theme</span>
          <div className="theme-choices" role="group" aria-label="Theme">
            <button aria-pressed={!dark} onClick={() => choose("light")}>
              <Sun size={16} />
              Light
            </button>
            <button aria-pressed={dark} onClick={() => choose("dark")}>
              <Moon size={16} />
              Dark
            </button>
          </div>
        </div>
        {"Notification" in window && (
          <>
            <h2>Notifications</h2>
            <label className="setting-row">
              Approval requests
              <input
                type="checkbox"
                checked={alerts}
                onChange={async (event) => {
                  if (!event.target.checked) {
                    setAlerts(false);
                    return;
                  }
                  const status =
                    Notification.permission === "default"
                      ? await Notification.requestPermission()
                      : Notification.permission;
                  setPermission(status);
                  setAlerts(status === "granted");
                }}
              />
            </label>
            <p>
              {permission === "denied"
                ? "Allow notifications in your browser settings."
                : "Alerts arrive while connected."}
            </p>
          </>
        )}
        <h2>Connection</h2>
        <button className="setting-row disconnect" onClick={exit}>
          {once ? <LogOut size={17} /> : <Lock size={17} />}
          Disconnect
        </button>
        <p>
          {once
            ? "You’ll need to scan a new code to reconnect."
            : "Your device stays paired. Unlock with your passkey to reconnect."}
        </p>
      </div>
    </section>
  );
}
