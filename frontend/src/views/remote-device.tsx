import { useState } from "react";
import {
  Check,
  Ellipsis,
  Laptop,
  Monitor,
  Palette,
  Pencil,
  Shield,
  Smartphone,
  Tablet,
  Trash2,
} from "lucide-react";
import { useCoding } from "@/coding/store";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { Schemas } from "@/lib/types";
import { cn } from "@/lib/utils";

type Profile = Schemas["DeviceProfile"];
type Device = Schemas["RemoteDevice"];
type Field = "name" | "appearance" | "permissions";
const icons = { phone: Smartphone, laptop: Laptop, desktop: Monitor, tablet: Tablet };
const colors = {
  blue: "#3683ed",
  purple: "#9861ed",
  green: "#21a770",
  yellow: "#eab521",
  orange: "#f27a32",
  red: "#e64c54",
  gray: "#858993",
};

export function DeviceIcon({ device, small }: { device: Profile; small?: boolean }) {
  const Icon = icons[device.icon];
  const color = colors[device.color];
  return (
    <span
      className={cn("flex shrink-0 items-center justify-center rounded-xl", small ? "size-6" : "size-10")}
      style={{ color, backgroundColor: color + "20" }}
    >
      <Icon className={small ? "size-4" : "size-5"} />
    </span>
  );
}

export function DeviceFields({
  profile,
  onChange,
  field,
}: {
  profile: Profile;
  onChange: (value: Profile) => void;
  field?: Field;
}) {
  const color = colors[profile.color];
  return (
    <div className="min-w-0 space-y-4 text-sm font-medium">
      {(!field || field === "name") && (
        <label className="block">
          Device name
          <Input
            className="mt-1.5"
            value={profile.name}
            maxLength={60}
            required
            onChange={(event) => onChange({ ...profile, name: event.target.value })}
          />
        </label>
      )}
      {(!field || field === "appearance") && (
        <>
          <fieldset>
            <legend className="mb-2">Icon</legend>
            <div className="flex flex-wrap gap-2">
              {(Object.keys(icons) as Profile["icon"][]).map((icon) => {
                const Icon = icons[icon];
                const selected = profile.icon === icon;
                return (
                  <Button
                    key={icon}
                    type="button"
                    size="icon-lg"
                    variant="outline"
                    aria-label={icon}
                    aria-pressed={selected}
                    style={
                      selected ? { color, borderColor: color, backgroundColor: color + "20" } : undefined
                    }
                    onClick={() => onChange({ ...profile, icon })}
                  >
                    <Icon className="size-5" />
                  </Button>
                );
              })}
            </div>
          </fieldset>
          <fieldset>
            <legend className="mb-2">Color</legend>
            <div className="flex flex-wrap gap-2.5">
              {(Object.keys(colors) as Profile["color"][]).map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-label={value}
                  aria-pressed={profile.color === value}
                  className="flex size-6 items-center justify-center rounded-full outline-offset-2 hover:scale-110 focus-visible:outline-2 aria-pressed:ring-2 aria-pressed:ring-offset-2 aria-pressed:ring-offset-background"
                  style={{ backgroundColor: colors[value], color: colors[value] }}
                  onClick={() => onChange({ ...profile, color: value })}
                >
                  {profile.color === value && <Check className="size-4 text-white" strokeWidth={3} />}
                </button>
              ))}
            </div>
          </fieldset>
        </>
      )}
      {field === "permissions" && (
        <div>
          <label className="flex cursor-pointer items-center justify-between gap-3">
            View only
            <Switch
              checked={!profile.control}
              onCheckedChange={(viewOnly) => onChange({ ...profile, control: !viewOnly })}
            />
          </label>
          <p className="mt-1 text-xs leading-5 font-normal text-muted-foreground">
            {profile.control
              ? "Send messages, stop tasks and edit files in Code mode."
              : "Read chats and review file changes."}
          </p>
        </div>
      )}
    </div>
  );
}

function status(device: Device) {
  if (device.status === "connected") return "Connected";
  if (!device.last_connected) return device.status === "ready" ? "Ready" : "Offline";
  const date = new Date(device.last_connected);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString())
    return "Last connected today at " + date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (date.toDateString() === yesterday.toDateString()) return "Last connected yesterday";
  return "Last connected " + date.toLocaleDateString();
}

export function DeviceRow({
  device,
  busy,
  update,
  remove,
}: {
  device: Device;
  busy: boolean;
  update: (profile: Profile, done: () => void) => void;
  remove: () => void;
}) {
  const workspace = useCoding((s) => s.workspace);
  const [editing, setEditing] = useState<Field>();
  const [draft, setDraft] = useState<Profile>();
  function edit(field: Field) {
    const { name, icon, color, control } = device;
    setDraft({ name, icon, color, control });
    setEditing(field);
  }
  function done() {
    setEditing(undefined);
  }
  return (
    <div className="px-4 py-3">
      <div className="flex items-center gap-3">
        <DeviceIcon device={device} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{device.name}</div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            {device.status === "connected" && (
              <span className="mr-1.5 inline-block size-1.5 rounded-full bg-emerald-500 align-middle" />
            )}
            {device.temporary && device.status !== "connected" ? "Reconnecting…" : status(device)}
            {!device.control && " · View only"}
            {device.temporary && " · One-time connection"}
          </div>
          {!device.all_chats && (
            <p className="truncate text-xs text-muted-foreground">
              {device.chats
                .map((id) => workspace?.threads.find((t) => t.id === id)?.title ?? "Unavailable chat")
                .join(", ")}
            </p>
          )}
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon" variant="ghost" aria-label={"Manage " + device.name} disabled={busy}>
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="remote-device-menu w-56">
            <DropdownMenuItem onSelect={() => edit("name")}>
              <Pencil />
              Rename
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => edit("appearance")}>
              <Palette />
              Change icon and color
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => edit("permissions")}>
              <Shield />
              Manage permissions
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={remove}>
              <Trash2 />
              {device.temporary ? "Disconnect" : "Remove device"}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {editing && draft && (
        <form
          className="mt-3 border-t pt-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy && draft.name.trim()) update(draft, done);
          }}
        >
          <DeviceFields profile={draft} onChange={setDraft} field={editing} />
          <div className="mt-4 flex justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={done}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={busy || !draft.name.trim()}>
              Save
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
