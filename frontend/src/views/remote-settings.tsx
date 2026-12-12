import { useEffect, useState } from "react";
import { LoaderCircle, QrCode, Smartphone } from "lucide-react";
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
  const [invitation, setInvitation] = useState<Schemas["RemoteInvitation"]>();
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
          if (!next.pending) setInvitation(undefined);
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
  function showInvitation(next: Schemas["RemoteInvitation"]) {
    setInvitation(next);
    setState((prev) => prev && { ...prev, pending: next.id, ready: false });
  }
  return { state, unavailable, invitation, showInvitation };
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
      aria-label="Connected remote devices"
      className="fixed top-10 right-4 z-50 rounded-xl border bg-background p-2 text-xs shadow-md"
    >
      {connected.map((device) => (
        <div key={device.id} className="flex items-center gap-2">
          <Smartphone className="size-4" /> Remote · {device.name}
          <Button
            size="xs"
            variant="outline"
            onClick={() => void remove(device.id).catch(() => toast.error("Could not revoke device"))}
          >
            Revoke
          </Button>
        </div>
      ))}
    </aside>
  );
}

type Actions = {
  state: State;
  busy: boolean;
  change: (action: () => Promise<unknown>) => Promise<void>;
};

function Devices({ state, busy, change }: Actions) {
  const workspace = useCoding((s) => s.workspace);
  if (!state.devices.length) return null;
  return (
    <NativeSection title="Paired devices">
      {state.devices.map((d) => (
        <div key={d.id} className="flex items-center gap-3 py-2">
          <Smartphone className="size-5 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium">
              {d.name} · {d.temporary ? "One-time connection" : d.status}
            </div>
            <p className="text-xs text-muted-foreground">
              {d.control ? "Control" : "View only"} ·{" "}
              {d.all_chats
                ? "All projects and chats"
                : d.chats
                    .map((id) => workspace?.threads.find((t) => t.id === id)?.title ?? "Unavailable chat")
                    .join(", ")}
            </p>
          </div>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void change(() => remove(d.id))}>
            {d.temporary ? "Disconnect" : "Revoke"}
          </Button>
        </div>
      ))}
      {state.devices.length > 1 && (
        <Button
          variant="outline"
          disabled={busy}
          onClick={() => void change(() => Promise.all(state.devices.map((d) => remove(d.id))))}
        >
          Revoke all devices
        </Button>
      )}
    </NativeSection>
  );
}

function PairDevice({
  state,
  busy,
  invite,
}: {
  state: State;
  busy: boolean;
  invite: (payload: Schemas["Invite"]) => void;
}) {
  const [control, setControl] = useState(false);
  if (state.devices.length >= 8) return <p className="text-sm">Remove a device before pairing another.</p>;
  function submit() {
    let number = 1;
    while (state.devices.some((d) => d.name === `Device ${number}`)) number++;
    invite({ name: `Device ${number}`, control, all_chats: true });
  }
  return (
    <NativeSection
      className="pt-0"
      title="Pair a device"
      description="Scan a QR code to access all your projects and chats, including new ones."
    >
      <div className="flex items-center justify-between gap-4 rounded-xl border px-4 py-3">
        <div>
          <label htmlFor="remote-control" className="cursor-pointer text-sm font-medium">
            Allow control
          </label>
          <p className="text-xs leading-5 text-muted-foreground">
            {control
              ? "Send messages, stop tasks and edit files in Code mode."
              : "View only. Read chats and review file changes."}
          </p>
        </div>
        <Switch id="remote-control" disabled={busy} checked={control} onCheckedChange={setControl} />
      </div>
      <Button className="mt-4" disabled={busy} onClick={submit}>
        <QrCode />
        Show QR code
      </Button>
    </NativeSection>
  );
}

function Pairing({
  state,
  invitation,
  cancel,
  busy,
  change,
}: Actions & {
  invitation?: Schemas["RemoteInvitation"];
  cancel: () => void;
}) {
  const id = state.pending;
  if (!id) return null;
  return (
    <section className="flex flex-col items-center gap-4 text-center">
      {state.code ? (
        <>
          <h3 className="text-base font-semibold">Does this code match your device?</h3>
          <p className="select-all font-mono text-4xl font-semibold tracking-widest">{state.code}</p>
          <p className="text-sm text-muted-foreground">
            {state.remember
              ? "This device can reconnect with its passkey."
              : "This connection ends when you close the page."}
          </p>
          <Button
            disabled={busy}
            onClick={() => void change(() => request("/api/remote/" + id + "/confirm", { method: "POST" }))}
          >
            Codes match
          </Button>
        </>
      ) : invitation?.id === id ? (
        <>
          <h3 className="text-base font-semibold">Scan with your phone’s camera</h3>
          <img className="rounded-xl" src={invitation.qr} width={256} height={256} alt="Pairing QR code" />
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            {state.ready ? (
              "Choose Connect once on your phone to skip passkey setup."
            ) : (
              <>
                <LoaderCircle className="size-4 animate-spin" />
                Connecting… You can scan now.
              </>
            )}
          </p>
        </>
      ) : (
        <p className="text-sm">Cancel and start again to get a new QR code.</p>
      )}
      <Button variant="ghost" disabled={busy} onClick={cancel}>
        Cancel pairing
      </Button>
    </section>
  );
}

export function RemoteSettings() {
  const { state, unavailable, invitation, showInvitation } = useRemote();
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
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
  function invite(payload: Schemas["Invite"]) {
    setCreating(true);
    void change(async () => {
      const result = await request<Schemas["RemoteInvitation"]>("/api/remote/invite", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      showInvitation(result);
    }).finally(() => setCreating(false));
  }
  return (
    <NativeView>
      <ViewHeading title="Remote Control" />
      {unavailable ? (
        <p role="alert">Unable to check remote connections.</p>
      ) : !state ? (
        <p>Loading…</p>
      ) : !state.enabled ? (
        <NativeSection
          title="Pairing unavailable"
          description="Open the Wavefunction desktop app to pair a device."
        >
          <span />
        </NativeSection>
      ) : (
        <>
          {state.pending ? (
            <Pairing
              state={state}
              invitation={invitation}
              busy={busy}
              change={change}
              cancel={() =>
                void change(async () => {
                  if (state.pending) await remove(state.pending);
                })
              }
            />
          ) : creating ? (
            <p role="status" className="flex items-center gap-2 text-sm">
              <LoaderCircle className="size-4 animate-spin" />
              Preparing QR code…
            </p>
          ) : (
            <>
              <PairDevice state={state} busy={busy} invite={invite} />
              <Devices state={state} busy={busy} change={change} />
            </>
          )}
        </>
      )}
    </NativeView>
  );
}
