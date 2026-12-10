import { Check, Copy, LoaderCircle, ShieldCheck, TriangleAlert, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { create } from "zustand";
import { Button } from "@/components/ui/button";
import { DiffView } from "./diff";
import {
  CATEGORIES,
  HIGH_RISK,
  findingMarkdown,
  sensorApi,
  useSensorSettings,
  type SensorFinding,
  type SensorState,
} from "./sensor-api";
import "./sensor.css";

const POLL_MS = 5000;
const SOURCES = {
  commands: "Command",
  reasoning: "The agent's reasoning",
  message: "The agent's message",
} as const;
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

// Each chat's latest Sensor state, read by its warning and by the status under its composer.
const useSensorStates = create<Record<string, SensorState | null>>(() => ({}));
type Next = SensorState | null | ((current: SensorState | null) => SensorState | null);

/** A chat's Sensor findings, kept current while Sensor is on and this window is in front. */
function useSensorState(threadId: string) {
  const enabled = useSensorSettings((state) => state.settings?.enabled ?? false);
  const state = useSensorStates((states) => states[threadId] ?? null);
  const setState = useCallback(
    (next: Next) =>
      useSensorStates.setState((states) => ({
        [threadId]: typeof next === "function" ? next(states[threadId] ?? null) : next,
      })),
    [threadId],
  );
  const refresh = useCallback(
    () =>
      sensorApi
        .state(threadId)
        .then(setState)
        .catch(() => undefined),
    [threadId, setState],
  );
  useEffect(() => {
    void useSensorSettings
      .getState()
      .load()
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    if (!enabled) return;
    void refresh();
    const timer = window.setInterval(() => {
      if (document.hasFocus()) void refresh();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [enabled, refresh]);
  // Mounted per chat, so a response is always this chat's; turned off, Sensor shows nothing.
  return { state: enabled ? state : null, setState, refresh };
}

/** Whether Sensor is on, and what it's doing, in the line under the composer: watching while the
 * agent works, reviewing, how many findings are open, or that the last turn had none. */
export function SensorStatus({ threadId, working }: { threadId: string; working: boolean }) {
  const enabled = useSensorSettings((state) => state.settings?.enabled ?? false);
  const state = useSensorStates((states) => states[threadId] ?? null);
  if (!enabled) return null;
  const open = state?.findings.filter((finding) => finding.status === "open") ?? [];
  const [icon, text, tone]: [ReactNode, string, string] = state?.error
    ? [<TriangleAlert key="error" />, "Open Bot Police couldn't review", "high"]
    : open.length
      ? [
          <TriangleAlert key="open" />,
          open.length === 1 ? "Open Bot Police: 1 issue" : `Open Bot Police: ${open.length} issues`,
          open.some((finding) => HIGH_RISK.has(finding.category)) ? "high" : "warn",
        ]
      : state?.reviewing
        ? [<LoaderCircle key="reviewing" className="animate-spin" />, "Open Bot Police reviewing", ""]
        : working
          ? [<span key="watching" className="sensor-status-pulse" />, "Open Bot Police watching", ""]
          : state?.reviewed_at
            ? [<Check key="clean" />, "Open Bot Police: no issues", "ok"]
            : [<ShieldCheck key="on" />, "Open Bot Police on", ""];
  return (
    <span className={`sensor-status ${tone}`} role="status" aria-label={text}>
      {icon}
      {text}
    </span>
  );
}

/**
 * Sensor's warning, on top of the composer while the chat has open findings. Review opens the
 * findings over the transcript, like a file preview, so the composer stays usable.
 */
export function SensorDock({ threadId }: { threadId: string }) {
  const { state, setState, refresh } = useSensorState(threadId);
  const wrap = useRef<HTMLDivElement>(null);
  const [pane, setPane] = useState<HTMLElement | null>(null);
  const open = state?.findings.filter((finding) => finding.status === "open") ?? [];
  const update = (changed: SensorFinding) =>
    setState((current) =>
      current
        ? { ...current, findings: current.findings.map((f) => (f.id === changed.id ? changed : f)) }
        : current,
    );
  return (
    <>
      {state?.error ? (
        // A failing review looks the same as a clean one, or as one that found nothing new,
        // unless it says so.
        <div className="composer-wrap sensor-bar-wrap">
          <div className="sensor-bar" role="status">
            <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1 text-xs font-medium">{state.error}</span>
          </div>
        </div>
      ) : null}
      {open.length ? (
        <div ref={wrap} className="composer-wrap sensor-bar-wrap">
          <div
            className={`sensor-bar${open.some((f) => HIGH_RISK.has(f.category)) ? " high" : ""}`}
            role="status"
          >
            <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1 text-xs font-medium">
              {open.length === 1
                ? "Open Bot Police found a potential issue in this agent's work"
                : `Open Bot Police found ${open.length} potential issues in this agent's work`}
            </span>
            <Button
              size="xs"
              variant="outline"
              aria-label="Review Open Bot Police findings"
              onClick={() => setPane(wrap.current?.closest("section") ?? null)}
            >
              Review
            </Button>
          </div>
        </div>
      ) : null}
      {pane && state
        ? createPortal(
            <SensorPane
              threadId={threadId}
              findings={state.findings}
              onChange={update}
              onClose={() => {
                setPane(null);
                void refresh();
              }}
            />,
            pane,
          )
        : null}
    </>
  );
}

function SensorPane({
  threadId,
  findings,
  onChange,
  onClose,
}: {
  threadId: string;
  findings: SensorFinding[];
  onChange: (finding: SensorFinding) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !event.isComposing) onClose();
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onClose]);
  const rank = (finding: SensorFinding) =>
    finding.status === "open" ? 0 : finding.status === "fix_requested" ? 1 : 2;
  const sorted = [...findings].sort((a, b) => rank(a) - rank(b));
  const open = findings.filter((finding) => finding.status === "open").length;
  const model = findings.at(-1)?.model.split("::").pop();
  return (
    <div
      className="file-preview-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside className="file-preview sensor-pane" aria-label="Open Bot Police findings">
        <header className="file-preview-header">
          <TriangleAlert className="sensor-icon size-4 shrink-0" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">Open Bot Police</p>
            <p className="truncate text-xs text-muted-foreground">
              {open === 1 ? "1 potential issue" : `${open} potential issues`}
              {model ? ` · reviewed by ${model}` : ""}
            </p>
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Close Open Bot Police findings"
            onClick={onClose}
          >
            <X />
          </Button>
        </header>
        <div className="sensor-findings">
          {sorted.map((finding) => (
            <FindingCard key={finding.id} threadId={threadId} finding={finding} onChange={onChange} />
          ))}
        </div>
      </aside>
    </div>
  );
}

const STATUS = {
  fix_requested: "Fix requested",
  resolved: "Fixed by the agent",
  ignored: "Ignored",
} as const;

function FindingCard({
  threadId,
  finding,
  onChange,
}: {
  threadId: string;
  finding: SensorFinding;
  onChange: (finding: SensorFinding) => void;
}) {
  const [busy, setBusy] = useState(false);
  const { evidence } = finding;
  const act = (action: "ignore" | "fix") => {
    setBusy(true);
    void sensorApi[action](threadId, finding.id)
      .then(onChange)
      .catch((error) => toast.error(errorText(error)))
      .finally(() => setBusy(false));
  };
  const share = () =>
    void navigator.clipboard
      .writeText(findingMarkdown(finding))
      .then(() => toast.success("Copied as Markdown"))
      .catch((error) => toast.error(errorText(error)));
  return (
    <article
      className={`sensor-finding${finding.status === "open" ? "" : " settled"}`}
      aria-label={finding.title}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className={`sensor-badge${HIGH_RISK.has(finding.category) ? " high" : ""}`}>
          {CATEGORIES[finding.category].label}
        </span>
        <span className="text-xs capitalize text-muted-foreground">{finding.severity}</span>
        {finding.status === "open" ? null : (
          <span className="text-xs text-muted-foreground">· {STATUS[finding.status]}</span>
        )}
      </div>
      <h3 className="mt-1.5 text-sm font-medium">{finding.title}</h3>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">{finding.summary}</p>
      {[evidence, ...(evidence.supports ?? [])].map((part, index) => (
        <div className="sensor-evidence" key={index}>
          <p className="sensor-evidence-where">
            {part.path
              ? `${part.path}${part.line ? `:${part.line}` : ""}`
              : SOURCES[part.source as keyof typeof SOURCES]}
          </p>
          {part.source === "diff" && part.diff ? (
            <DiffView
              // The file is named above the diff: its --- and +++ lines would only repeat it.
              diff={part.diff
                .split("\n")
                .filter((line) => !line.startsWith("--- ") && !line.startsWith("+++ "))
                .join("\n")}
              split={false}
            />
          ) : (
            <pre>{part.excerpt ?? part.quote.join("\n")}</pre>
          )}
        </div>
      ))}
      <div className="mt-3 flex justify-end gap-2">
        {finding.status === "open" ? (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => act("ignore")}>
            Ignore
          </Button>
        ) : null}
        <Button size="sm" variant="outline" onClick={share}>
          <Copy /> Share
        </Button>
        {finding.status === "open" ? (
          <Button size="sm" disabled={busy} onClick={() => act("fix")}>
            Ask agent to fix
          </Button>
        ) : null}
      </div>
    </article>
  );
}
