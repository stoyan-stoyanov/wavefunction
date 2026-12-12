import { useEffect, useState } from "react";
import { LoaderCircle, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { NativeSection, NativeView, ViewHeading } from "@/components/native-view";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { DeviceFields, DeviceIcon, DeviceRow } from "./remote-device";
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
          setInvitation((prev) => (prev?.id === next.pending ? prev : undefined));
          setUnavailable(false);
          if (next.active && (next.pending || next.devices.length))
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
          <DeviceIcon device={device} small />
          <span className="max-w-48 truncate">Remote · {device.name}</span>
          <Button
            size="xs"
            variant="outline"
            onClick={() =>
              void remove(device.id)
                .then(() => window.dispatchEvent(new Event(changed)))
                .catch(() => toast.error("Could not revoke device"))
            }
          >
            Revoke
          </Button>
        </div>
      ))}
    </aside>
  );
}

type Profile = Schemas["DeviceProfile"];

function defaultProfile(devices: State["devices"]): Profile {
  let name = "My phone";
  let number = 2;
  while (devices.some((d) => d.name === name)) name = "My phone " + number++;
  return { name, icon: "phone", color: "blue", control: false };
}

function Pairing({
  state,
  invitation,
  creating,
  busy,
  cancel,
  confirm,
}: {
  state: State;
  invitation?: Schemas["RemoteInvitation"];
  creating: boolean;
  busy: boolean;
  cancel: () => void;
  confirm: (id: string, profile: Profile) => void;
}) {
  const [profile, setProfile] = useState(() => defaultProfile(state.devices));
  const id = state.pending;
  return (
    <section
      id="pair-device"
      aria-label="Pair a device"
      className="@container relative mt-3 rounded-2xl border bg-card p-5"
    >
      <Button
        className="absolute top-2 right-2"
        size="icon-sm"
        variant="ghost"
        aria-label="Cancel pairing"
        disabled={busy}
        onClick={cancel}
      >
        <X />
      </Button>
      <div className="grid items-center gap-6 @lg:grid-cols-[minmax(0,1fr)_minmax(14rem,1fr)]">
        <DeviceFields profile={profile} onChange={setProfile} />
        <div className="flex min-w-0 flex-col items-center justify-center gap-3 text-center @lg:min-h-64">
          {id && state.code ? (
            <>
              <h3 className="text-sm font-medium">Does this code match your device?</h3>
              <p className="select-all font-mono text-3xl font-semibold tracking-widest">{state.code}</p>
              <p className="max-w-56 text-xs leading-5 text-muted-foreground">
                {state.remember
                  ? "This device can reconnect with its passkey."
                  : "This connection ends when you close the page."}
              </p>
              <Button disabled={busy || !profile.name.trim()} onClick={() => confirm(id, profile)}>
                Codes match
              </Button>
              {!profile.name.trim() && (
                <p role="alert" className="text-xs text-destructive">
                  Enter a device name.
                </p>
              )}
            </>
          ) : id && invitation?.id === id ? (
            <>
              <img
                className="rounded-xl border"
                src={invitation.qr}
                width={216}
                height={216}
                alt="Pairing QR code"
              />
              <div>
                <h3 className="text-sm font-medium">Scan to pair</h3>
                <p
                  role="status"
                  className="mt-1 flex min-h-5 items-center justify-center gap-1.5 text-xs text-muted-foreground"
                >
                  {state.ready ? (
                    "Use your phone’s camera."
                  ) : (
                    <>
                      <LoaderCircle className="size-3.5 animate-spin" />
                      Connecting… You can scan now.
                    </>
                  )}
                </p>
              </div>
            </>
          ) : creating ? (
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin" />
              Preparing QR code…
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">
              Close this panel and add a device again for a new QR code.
            </p>
          )}
        </div>
      </div>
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
  function invite() {
    setCreating(true);
    void change(async () => {
      const result = await request<Schemas["RemoteInvitation"]>("/api/remote/invite", {
        method: "POST",
        body: JSON.stringify({ all_chats: true } satisfies Schemas["Invite"]),
      });
      showInvitation(result);
    }).finally(() => setCreating(false));
  }
  const pairing = Boolean(state?.pending || creating);
  const cancel = () => {
    if (state?.pending) {
      const id = state.pending;
      void change(() => remove(id));
    }
  };
  return (
    <NativeView>
      <ViewHeading title="Remote Control" />
      {unavailable ? (
        <p role="alert">Unable to check remote connections.</p>
      ) : !state ? (
        <p>Loading…</p>
      ) : !state.enabled ? (
        <p className="text-sm text-muted-foreground">Open the Wavefunction desktop app to pair a device.</p>
      ) : (
        <>
          <div className="flex items-center justify-between gap-4 rounded-xl border bg-card px-4 py-3">
            <div>
              <label htmlFor="remote-power" className="cursor-pointer text-sm font-medium">
                Remote Control
              </label>
              <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
                Access Wavefunction from anywhere.
              </p>
            </div>
            <Switch
              id="remote-power"
              checked={state.active}
              disabled={busy}
              onCheckedChange={(active) =>
                void change(() => request("/api/remote", { method: "PUT", body: JSON.stringify({ active }) }))
              }
            />
          </div>
          {state.active && (
            <>
              {state.devices.length > 0 && (
                <NativeSection title="Paired devices">
                  <div className="divide-y rounded-xl border bg-card">
                    {state.devices.map((device) => (
                      <DeviceRow
                        key={device.id}
                        device={device}
                        busy={busy}
                        remove={() => void change(() => remove(device.id))}
                        update={(profile, done) =>
                          void change(async () => {
                            await request("/api/remote/" + device.id, {
                              method: "PUT",
                              body: JSON.stringify(profile),
                            });
                            done();
                          })
                        }
                      />
                    ))}
                  </div>
                </NativeSection>
              )}
              <div className="mt-5">
                {state.devices.length >= 8 ? (
                  <p className="text-sm text-muted-foreground">Remove a device before pairing another.</p>
                ) : (
                  <Button
                    aria-expanded={pairing}
                    aria-controls={pairing ? "pair-device" : undefined}
                    disabled={busy}
                    onClick={pairing ? cancel : invite}
                  >
                    <Plus />
                    Add a device
                  </Button>
                )}
                {pairing && (
                  <Pairing
                    state={state}
                    invitation={invitation}
                    creating={creating}
                    busy={busy}
                    cancel={cancel}
                    confirm={(id, profile) =>
                      void change(() =>
                        request("/api/remote/" + id + "/confirm", {
                          method: "POST",
                          body: JSON.stringify(profile),
                        }),
                      )
                    }
                  />
                )}
                <p className="mt-3 text-xs leading-5 text-muted-foreground">
                  New devices can access all projects and chats. Keep this computer awake and Wavefunction
                  open.
                </p>
              </div>
            </>
          )}
        </>
      )}
    </NativeView>
  );
}
