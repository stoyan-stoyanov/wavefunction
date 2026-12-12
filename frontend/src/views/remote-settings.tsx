import { useEffect, useState } from "react";
import { Smartphone } from "lucide-react";
import { toast } from "sonner";
import { NativeSection, NativeView, ViewHeading } from "@/components/native-view";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useCoding } from "@/coding/store";
import { request } from "@/lib/transport";
import type { Schemas } from "@/lib/types";

type State = Schemas["RemoteState"];
const changed = "wavefunction:remote-changed";
function useRemote() {
  const [state, setState] = useState<State>();
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    let disposed = false;
    let timer: number;
    let serial = 0;
    function refresh() {
      const fetchId = ++serial;
      window.clearTimeout(timer);
      request<State>("/api/remote")
        .then((next) => {
          if (disposed || fetchId !== serial) return;
          setState(next);
          setUnavailable(false);
          if (next.pending || next.devices.length)
            timer = window.setTimeout(refresh, next.pending ? 1000 : 5000);
        })
        .catch(() => {
          if (disposed || fetchId !== serial) return;
          setUnavailable(true);
          timer = window.setTimeout(refresh, 10000);
        });
    }
    refresh();
    window.addEventListener(changed, refresh);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      window.removeEventListener(changed, refresh);
    };
  }, []);
  return { state, unavailable };
}

async function remove(id: string) {
  await request("/api/remote/" + id, { method: "DELETE" });
  window.dispatchEvent(new Event(changed));
}

export function RemoteIndicator() {
  const { state } = useRemote();
  const connected = state?.devices.filter((d) => d.status === "connected");
  if (!connected?.length) return null;
  return (
    <aside
      aria-label="Connected remote browsers"
      className="fixed top-10 right-4 z-50 rounded-xl border bg-background p-2 text-xs shadow-md"
    >
      {connected.map((device) => (
        <div key={device.id} className="flex items-center gap-2">
          <Smartphone className="size-4" /> Remote · {device.name}
          <Button
            size="xs"
            variant="outline"
            onClick={() => void remove(device.id).catch(() => toast.error("Could not revoke browser"))}
          >
            Revoke
          </Button>
        </div>
      ))}
    </aside>
  );
}

function PairedBrowsers({
  state,
  busy,
  change,
}: {
  state: State;
  busy: boolean;
  change: (action: () => Promise<unknown>) => Promise<void>;
}) {
  const workspace = useCoding((s) => s.workspace);
  return (
    <NativeSection title="Paired browsers" description={state.origin}>
      {state.devices.length === 0 ? (
        <p className="text-sm text-muted-foreground">No paired browsers. Remote access is off.</p>
      ) : (
        state.devices.map((d) => (
          <div key={d.id} className="flex items-center justify-between gap-3 py-2">
            <div>
              <strong>{d.name}</strong> · {d.status}
              <p className="text-xs text-muted-foreground">
                {d.control ? "Control" : "View only"} ·{" "}
                {d.chats
                  .map((id) => workspace?.threads.find((t) => t.id === id)?.title ?? "Unavailable chat")
                  .join(", ")}
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void change(() => remove(d.id))}
            >
              Revoke
            </Button>
          </div>
        ))
      )}
      {state.devices.length > 1 ? (
        <Button
          variant="outline"
          disabled={busy}
          onClick={() => void change(() => Promise.all(state.devices.map((d) => remove(d.id))))}
        >
          Revoke all browsers
        </Button>
      ) : null}
    </NativeSection>
  );
}

export function RemoteSettings() {
  const { state, unavailable } = useRemote();
  const workspace = useCoding((s) => s.workspace);
  const [name, setName] = useState("");
  const [control, setControl] = useState(false);
  const [chats, setChats] = useState<string[]>([]);
  const [invitation, setInvitation] = useState<Schemas["RemoteInvitation"]>();
  const [busy, setBusy] = useState(false);
  const threads =
    workspace?.threads.filter(
      (t) =>
        !t.archived &&
        !t.parent_thread_id &&
        t.mode !== "full" &&
        t.worktree_status !== "deleted" &&
        t.folder,
    ) ?? [];
  async function change(action: () => Promise<unknown>) {
    setBusy(true);
    try {
      await action();
      window.dispatchEvent(new Event(changed));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Remote Control could not be updated.");
    } finally {
      setBusy(false);
    }
  }
  const current = state?.pending;
  async function invite() {
    const result = await request<Schemas["RemoteInvitation"]>("/api/remote/invite", {
      method: "POST",
      body: JSON.stringify({ name, control, chats }),
    });
    setInvitation(result);
    setControl(false);
    setName("");
    setChats([]);
  }
  return (
    <NativeView>
      <ViewHeading title="Remote Control" />
      <p className="text-sm text-muted-foreground">
        Experimental. Pair a browser you trust. Keep this computer awake and Wavefunction open. The relay sees
        connection metadata. Your browser and desktop decrypt the shared chats.
      </p>
      {unavailable ? (
        <p role="alert">Unable to check remote connections.</p>
      ) : !state ? (
        <p>Loading…</p>
      ) : !state.enabled ? (
        <NativeSection
          title="Pairing unavailable"
          description="Remote Control requires an authenticated desktop build. It stays off in browser development mode."
        >
          <span />
        </NativeSection>
      ) : (
        <>
          <PairedBrowsers state={state} busy={busy} change={change} />
          {current ? (
            <NativeSection
              title={state.code ? "Verify your browser" : "Scan with your phone’s camera"}
              description="This invitation expires in two minutes. Keep it private."
            >
              {state.code ? (
                <div className="space-y-3">
                  <p className="text-3xl font-semibold tracking-widest">{state.code}</p>
                  <p className="text-sm">Only confirm if this code matches the one on your own browser.</p>
                  <Button
                    disabled={busy}
                    onClick={() =>
                      void change(() => request("/api/remote/" + current + "/confirm", { method: "POST" }))
                    }
                  >
                    Codes match
                  </Button>
                </div>
              ) : !state.ready ? (
                <p role="status">Connecting to the relay…</p>
              ) : invitation?.id === current ? (
                <img src={invitation.qr} width={280} height={280} alt="Pairing QR code" />
              ) : (
                <p>Cancel and pair again to show a new code.</p>
              )}
              <Button
                className="mt-2"
                variant="outline"
                disabled={busy}
                onClick={() => void change(() => remove(current))}
              >
                Cancel pairing
              </Button>
            </NativeSection>
          ) : (
            <NativeSection
              title="Pair a browser"
              description="Select up to 30 chats with folders. Sharing includes recent messages, findings and changes in the entire checkout. Full Access chats and helpers are unavailable."
            >
              <input
                aria-label="Browser name"
                className="w-full rounded-lg border bg-transparent px-3 py-2 text-sm"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={60}
                placeholder="Browser name"
              />
              <div className="my-3 max-h-48 overflow-auto">
                {threads.length ? (
                  threads.map((t) => (
                    <label key={t.id} className="flex cursor-pointer items-center gap-2 py-1 text-sm">
                      <input
                        type="checkbox"
                        checked={chats.includes(t.id)}
                        onChange={(e) =>
                          setChats(e.target.checked ? [...chats, t.id] : chats.filter((id) => id !== t.id))
                        }
                      />
                      {workspace?.projects.find((p) => p.id === t.project_id)?.name ?? "Unassigned"} ·{" "}
                      {t.title}
                    </label>
                  ))
                ) : (
                  <p className="text-sm">No eligible chats. Open a chat in a folder first.</p>
                )}
              </div>
              <label className="flex items-center gap-3 text-sm">
                <Switch checked={control} onCheckedChange={setControl} />
                Allow control
              </label>
              <p className="my-3 text-xs text-muted-foreground">
                {control
                  ? "This browser can stop tasks, start and steer remote tasks, answer their questions and edit files in Code mode. Review changes before running code. Commands, connectors and approvals stay on the desktop."
                  : "This browser can view shared chats and diffs without changing anything."}
              </p>
              <Button
                disabled={busy || !name.trim() || !chats.length || chats.length > 30}
                onClick={() => void change(invite)}
              >
                Pair browser
              </Button>
            </NativeSection>
          )}
        </>
      )}
    </NativeView>
  );
}
