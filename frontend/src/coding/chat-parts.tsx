import type { ReactNode } from "react";
import { ArrowUp, LoaderCircle } from "lucide-react";

export function UserBubble({
  text,
  label,
  children,
}: {
  text: string;
  label?: string;
  children?: ReactNode;
}) {
  return (
    <div className="user-message-bubble">
      {label ? <p className="mb-1 text-[10px] text-muted-foreground">{label}</p> : null}
      <div className="whitespace-pre-wrap break-words text-[15px] leading-7">{text}</div>
      {children}
    </div>
  );
}

export function AssistantMessage({ progress, children }: { progress: boolean; children: ReactNode }) {
  return (
    <div
      className={`agent-message${progress ? " agent-progress" : ""}`}
      role="group"
      aria-label="Assistant response"
    >
      {children}
    </div>
  );
}

export function TaskStatus({ status, children }: { status: string; children?: ReactNode }) {
  return (
    <span
      className="flex items-center gap-1.5 text-[11px] text-muted-foreground"
      role="status"
      aria-label="Task status"
    >
      <LoaderCircle className="size-3 animate-spin" />
      {status}
      {children}
    </span>
  );
}

export function SendButton({
  action,
  disabled,
  sending,
  onClick,
}: {
  action: string;
  disabled: boolean;
  sending: boolean;
  onClick: () => void;
}) {
  return (
    <button className="send-button" aria-label={action} title={action} disabled={disabled} onClick={onClick}>
      {sending ? <LoaderCircle className="size-4 animate-spin" /> : <ArrowUp className="size-4" />}
    </button>
  );
}

/** Where the conversation was compacted mid-task, and how that went. */
export function CompactionNote({ state, active }: { state: "running" | "done" | "failed"; active: boolean }) {
  return (
    <div className="context-compacted" role="status">
      {state === "running" && active ? <LoaderCircle className="size-3 animate-spin" /> : null}
      <span>
        {state === "done"
          ? "Context compacted"
          : state === "failed"
            ? "Compaction failed"
            : active
              ? "Compacting the conversation…"
              : "Compaction stopped"}
      </span>
    </div>
  );
}
