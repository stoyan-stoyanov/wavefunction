import { useEffect, useRef, useState } from "react";
import type { Request } from "./workspace";

export const choices = {
  approval: "Approval requests",
  input: "Questions",
  run_completed: "Completed tasks",
  run_failed: "Failed tasks",
  sound: "Sound",
};
export type Alerts = Record<keyof typeof choices, boolean>;
const messages = {
  approval: "A task needs your approval.",
  input: "A task needs your input.",
  run_completed: "A task finished.",
  run_failed: "A task failed.",
};
type Page = { cursor: string; items: { kind: keyof typeof messages; thread: string }[] };
const approvalsKey = "wavefunction.remote.approvals";
const key = "wavefunction.remote.notifications";
function preferences(): Alerts {
  const defaults = { approval: false, input: false, run_completed: false, run_failed: false, sound: true };
  try {
    if (Notification.permission !== "granted") return defaults;
    const saved = JSON.parse(localStorage.getItem(key) ?? "{}");
    return {
      approval: localStorage.getItem(approvalsKey) === "on",
      input: saved.input === true,
      run_completed: saved.run_completed === true,
      run_failed: saved.run_failed === true,
      sound: saved.sound !== false,
    };
  } catch {
    return defaults;
  }
}

// A notification can outlive its tab. Only this workspace can resolve its
// random token. Keep titles, chat IDs and messages out of OS notification data.
export function useNotifications(request: Request, paused: boolean, open: (id: string) => void) {
  const [alerts, setAlerts] = useState(preferences);
  const cursor = useRef("");
  const [targets] = useState(() => new Map<string, string>());
  useEffect(() => {
    function click(event: MessageEvent) {
      const thread = targets.get(event.data?.wavefunctionAlert);
      if (thread && !paused) {
        open(thread);
        window.focus();
      }
    }
    navigator.serviceWorker?.addEventListener("message", click);
    return () => navigator.serviceWorker?.removeEventListener("message", click);
  }, [open, paused, targets]);
  useEffect(() => {
    try {
      localStorage.setItem(approvalsKey, alerts.approval ? "on" : "off");
      localStorage.setItem(key, JSON.stringify(alerts));
    } catch {
      /* Session only. */
    }
    if (!alerts.approval && !alerts.input && !alerts.run_completed && !alerts.run_failed) {
      cursor.current = "";
      targets.clear();
      return;
    }
    if (paused) return;
    let disposed = false;
    let timer: number;
    async function check() {
      const page = await request<Page>({ op: "notifications", revision: cursor.current });
      if (disposed) return;
      if (page) {
        cursor.current = page.cursor;
        for (const { kind, thread } of page.items) {
          if (!alerts[kind] || !messages[kind]) continue;
          try {
            const registration = await navigator.serviceWorker?.getRegistration();
            if (disposed) return;
            const token = crypto.randomUUID();
            const options = {
              body: messages[kind],
              tag: "wavefunction-" + kind,
              silent: !alerts.sound,
              data: { wavefunctionAlert: token },
            };
            if (registration) {
              if (targets.size >= 32) targets.delete(targets.keys().next().value!);
              targets.set(token, thread);
              await registration.showNotification("Wavefunction", options);
            } else {
              const notification = new Notification("Wavefunction", options);
              notification.onclick = () => {
                if (!disposed) {
                  window.focus();
                  open(thread);
                }
              };
            }
          } catch {
            /* The browser may have revoked permission. */
          }
        }
      }
      if (!disposed) timer = window.setTimeout(check, 5000);
    }
    void check();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [alerts, paused, request, targets, open]);
  return { alerts, setAlerts };
}
