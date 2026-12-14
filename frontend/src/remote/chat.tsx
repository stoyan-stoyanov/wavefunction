import { useChatScroll } from "./scroll";
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  X,
  Paperclip,
  ShieldOff,
  Code,
  FileDiff,
  ListChecks,
  RefreshCw,
  Square,
  SquarePen,
} from "lucide-react";
import { Streamdown, type Components } from "streamdown";
import { AssistantMessage, CompactionNote, SendButton, TaskStatus, UserBubble } from "../coding/chat-parts";
import { runActivity } from "../coding/run-status";
import { VisualBlock } from "./preview";
import { Attachment, Computer, type ChatFile } from "./media";
import type { Request, Thread } from "./workspace";

type Message = {
  id?: string;
  role: "user" | "assistant" | "stream" | "status" | "compaction" | "media";
  text: string;
  files?: ChatFile[];
};
type QuestionGroup = { id: string; questions: { id: string; title: string; options: { label: string }[] }[] };
type Transcript = {
  revision: string;
  scope: string;
  older?: string | null;
  messages: Message[];
  screen?: ChatFile;
  screen_run?: string;
  findings: { title: string; severity: string; summary: string }[];
  questions: QuestionGroup[];
  control?: boolean;
  view_only: boolean;
  chat_only?: boolean;
  status: string;
  run: string | null;
  latest: string | null;
  sequence: number;
  remote: boolean;
  compacting?: boolean;
  activity?: Parameters<typeof runActivity>[0];
  mode: string;
  model?: string;
  models?: { id: string; label: string; provider: string; selected: boolean }[];
  approvals?: ApprovalCard[];
};
type ApprovalCard = {
  target: string;
  title?: string;
  sequence: number;
  requests: {
    kind?: string;
    description?: string;
    command?: string;
    reason?: string;
    cwd?: string;
    danger?: string;
    outside_sandbox?: boolean;
  }[];
};
type Command = {
  op: "send" | "steer" | "stop" | "answer" | "approve" | "decline" | "configure";
  target?: string;
  sequence?: number;
  mode?: string;
  choice?: string;
  attachments?: File[];
  progress?: (fraction: number) => void;
  text?: string;
  answers?: Record<string, string>;
};
type Act = (command: Command) => Promise<boolean>;

// Keep desktop Markdown formatting without fetching images or opening local files.
const components: Components = {
  img: ({ alt }) => <span>{alt || "Image"}</span>,
  a: ({ href, children }) =>
    href && /^https?:\/\//i.test(href) ? (
      <a href={href} target="_blank" rel="noreferrer noopener">
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
};
const plugins = {
  renderers: [{ language: ["html", "htm", "mermaid", "mmd", "svg"], component: VisualBlock }],
};
const controls = { table: false, code: { copy: true, download: false } };
const Turn = memo(function Turn({ role, text }: Message) {
  if (role === "user")
    return (
      <div className="user-message" role="group" aria-label="Your message">
        <UserBubble text={text} />
      </div>
    );
  if (role === "status") return <div className="run-error">{text}</div>;
  if (role === "compaction")
    return <CompactionNote state={text === "done" ? "done" : "failed"} active={false} />;
  return (
    <AssistantMessage progress={role === "stream"}>
      <div className="coding-answer">
        <Streamdown
          className="coding-markdown"
          skipHtml
          components={components}
          plugins={plugins}
          controls={controls}
          isAnimating={role === "stream"}
        >
          {text}
        </Streamdown>
      </div>
    </AssistantMessage>
  );
});

function Activity({ data }: { data: Transcript }) {
  if (!data.run) return null;
  if (data.status === "queued") return <TaskStatus status="Queued" />;
  if (data.status.startsWith("waiting")) return <TaskStatus status="Waiting for you" />;
  const activity = data.activity ?? [];
  const status = runActivity(activity);
  if (data.compacting || (!status && activity.at(-1)?.event_type === "summarization_started"))
    return <CompactionNote state="running" active />;
  return <TaskStatus status={status ?? "Working"} />;
}

function Questions({
  data,
  allowed,
  act,
  busy,
}: {
  data: Transcript;
  allowed: boolean;
  act: Act;
  busy: boolean;
}) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const canAnswer = allowed && data.remote;
  if (!data.questions.length) return null;
  return (
    <section className="approval-card">
      {data.questions.flatMap((group) =>
        group.questions.map((q) => {
          const key = group.id + ":" + q.id;
          return (
            <div key={key} className="question">
              <label htmlFor={key}>{q.title}</label>
              {q.options.map((option) => (
                <button
                  key={option.label}
                  disabled={!canAnswer}
                  aria-pressed={answers[key] === option.label}
                  onClick={() => setAnswers({ ...answers, [key]: option.label })}
                >
                  {option.label}
                </button>
              ))}
              {canAnswer && (
                <input
                  id={key}
                  placeholder="Your answer"
                  maxLength={4000}
                  value={answers[key] ?? ""}
                  onChange={(e) => setAnswers({ ...answers, [key]: e.target.value })}
                />
              )}
            </div>
          );
        }),
      )}
      {canAnswer && (
        <button className="primary" disabled={busy} onClick={() => void act({ op: "answer", answers })}>
          Send answers
        </button>
      )}
    </section>
  );
}

function TaskDetails({
  data,
  allowed,
  busy,
  act,
}: Pick<ComposerProps, "data" | "busy" | "act"> & { allowed: boolean }) {
  return (
    <>
      <Activity data={data} />
      {data.findings.map((finding, i) => (
        <details className="approval-card" key={i}>
          <summary>
            Open Bot Police · {finding.severity} · {finding.title}
          </summary>
          <p>{finding.summary}</p>
        </details>
      ))}
      {allowed &&
        data.approvals?.map((card) => (
          <Approval key={card.target + ":" + card.sequence} card={card} act={act} busy={busy} />
        ))}
      <Questions key={data.run + ":" + data.sequence} data={data} act={act} allowed={allowed} busy={busy} />
    </>
  );
}

function Approval({ card, act, busy }: { card: ApprovalCard; act: Act; busy: boolean }) {
  const { target, sequence } = card;
  const irreversible = card.requests.some((item) => item.kind === "irreversible");
  return (
    <section className="approval-card space-y-3" aria-label="Approval required">
      <h3 className={irreversible ? "font-medium text-destructive" : "font-medium"}>
        {irreversible ? "This can’t be undone" : "Approval required"}
      </h3>
      {card.title && <p className="text-muted-foreground">Helper · {card.title}</p>}
      {card.requests.map((item, i) => (
        <div key={i} className="space-y-1 break-words">
          {item.command !== undefined ? (
            <>
              {item.danger && <p>{item.danger}</p>}
              {(item.kind === "outside_sandbox" || item.outside_sandbox) && (
                <p>Runs outside the sandbox on your computer.</p>
              )}
              {item.reason && <p className="text-muted-foreground">{item.reason}</p>}
              <pre className="whitespace-pre-wrap break-all">{item.command}</pre>
              <p className="text-xs text-muted-foreground">In {item.cwd}</p>
            </>
          ) : (
            <p>{item.description}</p>
          )}
        </div>
      ))}
      <div className="approval-actions">
        <button
          className="primary"
          disabled={busy}
          onClick={() => void act({ op: "approve", target, sequence })}
        >
          Approve
        </button>
        <button disabled={busy} onClick={() => void act({ op: "decline", target, sequence })}>
          Decline
        </button>
      </div>
    </section>
  );
}

function Pickers({ data, busy, act }: Pick<ComposerProps, "data" | "busy" | "act">) {
  const disabled = busy || !!data.run;
  const Mode = data.mode === "plan" ? ListChecks : data.mode === "full" ? ShieldOff : Code;
  const models = data.models ?? [];
  return (
    <>
      <select
        className="model-selector truncate"
        aria-label="Model"
        disabled={disabled || models.length < 2}
        value={models.find((m) => m.selected)?.id ?? ""}
        onChange={(e) => void act({ op: "configure", choice: e.target.value })}
      >
        {!models.length && <option value="">{data.model}</option>}
        {models.map((m) => (
          <option key={m.id} value={m.id}>
            {m.label}
            {models.some((n) => n.id !== m.id && n.label === m.label) ? " · " + m.provider : ""}
          </option>
        ))}
      </select>
      <label className="composer-chip">
        <Mode size={14} />
        <select
          aria-label="Access mode"
          disabled={disabled || !models.length}
          value={data.mode}
          onChange={(e) => void act({ op: "configure", mode: e.target.value })}
        >
          <option value="auto">Code</option>
          <option value="plan">Plan</option>
          <option value="full">Full access</option>
        </select>
      </label>
    </>
  );
}

async function upload(
  request: Request,
  target: Record<string, unknown>,
  files: File[],
  batch: string,
  progress: Command["progress"],
) {
  const step = 18 * 1024;
  let sent = 0;
  const total = files.reduce((sum, file) => sum + file.size, 0);
  progress?.(0);
  for (const [index, file] of files.entries()) {
    for (let offset = 0; offset < Math.max(1, file.size); offset += step) {
      const bytes = new Uint8Array(await file.slice(offset, offset + step).arrayBuffer());
      const chunk = btoa(String.fromCharCode(...bytes));
      const ack = await request<{ accepted: boolean }>({
        ...target,
        op: "upload",
        batch,
        index,
        offset,
        name: file.name,
        size: file.size,
        chunk,
      });
      if (!ack?.accepted) return false;
      sent += bytes.length;
      progress?.(sent / Math.max(1, total));
    }
  }
  return true;
}

type ComposerProps = {
  request: Request;
  data: Transcript;
  act: Act;
  busy: boolean;
  drafts: Map<string, string>;
  thread: string;
};

function useComposerInput(open: boolean) {
  const input = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    const resize = () => {
      el.style.height = "auto";
      el.style.height = el.scrollHeight + "px";
    };
    resize();
    el.addEventListener("input", resize);
    window.addEventListener("resize", resize);
    return () => {
      el.removeEventListener("input", resize);
      window.removeEventListener("resize", resize);
    };
  }, [open]);
  return input;
}

function useAttachments(busy: boolean) {
  const picker = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [fileError, setFileError] = useState("");
  const [progress, setProgress] = useState<number>();

  const list = (
    <>
      {progress !== undefined && (
        <progress className="mx-3" aria-label="Uploading attachments" value={progress} />
      )}
      {fileError && (
        <p className="draft-hint" role="alert">
          {fileError}
        </p>
      )}
      {!!files.length && (
        <div className="flex flex-wrap gap-1 pl-3 pr-10 pt-2">
          {files.map((file, i) => (
            <button
              key={i}
              className="flex min-w-0 items-center gap-1 text-xs"
              disabled={busy}
              aria-label={"Remove " + file.name}
              onClick={() => {
                setFiles(files.filter((_, j) => i !== j));
                setFileError("");
              }}
            >
              <span className="truncate">{file.name}</span>
              <X size={14} />
            </button>
          ))}
        </div>
      )}
    </>
  );
  const button = (
    <>
      <input
        accept=".pdf,.md,.markdown,.txt,.csv,.tsv,.json,.yaml,.yml,.xml,.html,.htm,.log,.docx,.xlsx,.pptx,.png,.jpg,.jpeg,.webp,.gif"
        ref={picker}
        type="file"
        hidden
        multiple
        onChange={(event) => {
          const next = [...files, ...Array.from(event.target.files ?? [])];
          event.target.value = "";
          if (next.length > 8 || next.reduce((n, file) => n + file.size, 0) > 20 * 1024 * 1024) {
            setFileError("Attach up to 8 files, 20 MB total.");
            return;
          }
          setFileError("");
          setFiles(next);
        }}
      />
      <button
        aria-label="Attach files"
        className="icon-button"
        disabled={busy}
        onClick={() => picker.current?.click()}
      >
        <Paperclip size={18} />
      </button>
    </>
  );
  return {
    files,
    list,
    button,
    setProgress,
    unreadable: () => setFileError("Couldn’t send attachments. Check the chat before trying again."),
    clear: () => {
      setFiles([]);
      setFileError("");
    },
  };
}

function Composer({ data, act, busy, drafts, thread, request }: ComposerProps) {
  const [draft, setDraft] = useState(drafts.get(thread) ?? "");
  const [open, setOpen] = useState(false);
  const attachments = useAttachments(busy);
  const input = useComposerInput(open);
  const available = !data.run || (data.remote && data.status === "running");
  const action = data.run ? "Steer" : "Send";
  function edit(value: string) {
    setDraft(value);
    if (value) drafts.set(thread, value);
    else drafts.delete(thread);
  }
  async function submit() {
    if (!draft.trim() || busy || !available) return;
    let accepted = false;
    try {
      accepted = await act({
        op: data.run ? "steer" : "send",
        text: draft,
        attachments: attachments.files,
        progress: attachments.setProgress,
      });
    } catch {
      attachments.unreadable();
      return;
    } finally {
      attachments.setProgress(undefined);
    }
    if (accepted) attachments.clear();
    if (accepted && drafts.get(thread) === draft) {
      edit("");
      setOpen(false);
    }
  }
  const stop = data.run && (!data.chat_only || data.remote) && (
    <button
      className="icon-button"
      aria-label="Stop"
      disabled={busy}
      onClick={() => void act({ op: "stop" })}
    >
      <Square className="fill-current size-4" />
    </button>
  );
  return (
    <div className={open ? "remote-dock composer-dock" : "remote-dock"}>
      {data.screen && (
        <Computer
          key={data.screen_run ?? data.scope}
          request={request}
          scope={data.scope}
          thread={thread}
          file={data.screen}
          active={!!data.run && data.screen_run === data.run}
        />
      )}
      {open ? (
        <div className="coding-composer">
          {attachments.list}
          <textarea
            rows={1}
            aria-label="Message"
            autoFocus
            ref={input}
            maxLength={12000}
            value={draft}
            placeholder={
              available && data.run
                ? "Steer the current task…"
                : "Ask Wavefunction to build, fix, or explore…"
            }
            onChange={(e) => edit(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setOpen(false);
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing &&
                (e.metaKey || e.ctrlKey || matchMedia("(pointer: fine)").matches)
              ) {
                e.preventDefault();
                void submit();
              }
            }}
          />
          <button
            className="icon-button close-composer"
            aria-label="Close message input"
            onClick={() => setOpen(false)}
          >
            <X size={18} />
          </button>
          {!available && (
            <p className="draft-hint">
              {data.questions.length ? "Waiting for your answer" : "Send when the desktop task finishes"}
            </p>
          )}
          <div className="composer-toolbar">
            <Pickers data={data} act={act} busy={busy} />
            <span className="flex-1" />
            {!!data.models?.length && attachments.button}
            {stop}
            <SendButton
              action={action}
              disabled={!available || !draft.trim() || busy}
              sending={busy}
              onClick={() => void submit()}
            />
          </div>
        </div>
      ) : (
        <div className="closed-composer">
          {stop}
          <button
            className="open-composer"
            aria-label="Message Wavefunction"
            title="Message Wavefunction"
            onClick={() => setOpen(true)}
          >
            <SquarePen size={21} />
            {draft && <span className="draft-dot" aria-label="Draft" />}
          </button>
        </div>
      )}
    </div>
  );
}

function Changes({
  files,
  read,
  back,
}: {
  files: { paths: string[]; total: number };
  read: (path: string) => Promise<{ diff: string } | undefined>;
  back: () => void;
}) {
  const [current, setCurrent] = useState<{ path: string; diff: string }>();
  const [busy, setBusy] = useState(false);
  return (
    <div className="remote-changes">
      <nav>
        <button className="icon-button" aria-label="Back to chat" disabled={busy} onClick={back}>
          <ArrowLeft size={18} />
        </button>
        <h2>Changes · {files.total}</h2>
      </nav>
      {files.paths.map((path) => (
        <div key={path}>
          <button
            disabled={busy}
            aria-expanded={path === current?.path}
            onClick={async () => {
              if (current?.path === path) return setCurrent(undefined);
              setBusy(true);
              const data = await read(path);
              if (data) setCurrent({ path, diff: data.diff });
              setBusy(false);
            }}
          >
            <FileDiff size={16} />
            {path}
          </button>
          {current?.path === path && <pre>{current.diff}</pre>}
        </div>
      ))}
      {!files.total && <p>No file changes</p>}
      {files.total > files.paths.length && <p>See remaining files on the desktop.</p>}
    </div>
  );
}

type ChatProps = {
  thread: Thread;
  control: boolean;
  media?: boolean;
  history?: boolean;
  request: Request;
  back: () => void;
  revision: number;
  drafts: Map<string, string>;
};
function ChatNavigation({
  thread,
  data,
  busy,
  back,
  changes,
  refresh,
  visible,
}: Pick<ChatProps, "thread" | "back"> & {
  visible: boolean;
  data?: Transcript;
  busy: boolean;
  changes: () => void;
  refresh: () => void;
}) {
  return (
    <>
      {!visible && (
        <button
          className="icon-button narrow-only quick-back"
          disabled={busy}
          aria-label="Back to projects"
          onClick={back}
        >
          <ArrowLeft size={20} />
        </button>
      )}
      <nav className="shell-titlebar" aria-label="Chat" data-visible={visible}>
        <button
          className="icon-button narrow-only"
          aria-label="Back to projects"
          disabled={busy}
          onClick={back}
        >
          <ArrowLeft size={19} />
        </button>
        <h2 className="truncate">{thread.title}</h2>
        {data && !data.view_only && !data.chat_only && (
          <button className="icon-button" disabled={busy} aria-label="Changes" onClick={changes}>
            <FileDiff size={18} />
          </button>
        )}
        <button className="icon-button" disabled={busy} aria-label="Refresh" onClick={refresh}>
          <RefreshCw size={16} />
        </button>
      </nav>
    </>
  );
}

function actionTarget(data: Transcript, thread: string) {
  return { thread, scope: data.scope, run: data.run || data.latest, sequence: data.sequence ?? 0 };
}

type Source = {
  scope: string;
  thread: string;
  request: Request;
  originals: Map<string, Blob>;
};

function Messages({ messages, source }: { messages: Message[]; source: Source }) {
  return messages.map((message, i) => (
    <Fragment key={message.id ?? i}>
      {message.role !== "media" && <Turn role={message.role} text={message.text} />}
      {message.files?.map((file) => (
        <Attachment
          key={source.scope + "/" + file.id}
          cache={source.originals}
          file={file}
          request={source.request}
          thread={source.thread}
          scope={source.scope}
        />
      ))}
    </Fragment>
  ));
}

type HistoryProps = {
  source: Source;
  media?: boolean;
  viewport: React.RefObject<HTMLDivElement | null>;
  compensate: (delta: number) => void;
  live: Set<string | undefined>;
  retry: string;
};

// Only keep a cursor and measured space outside the reading window. The same
// observer prefetches on the way up and hydrates vacated pages on the way down.
function HistoryPage({
  before,
  start,
  discover,
  source,
  media,
  viewport,
  compensate,
  live,
  retry,
}: HistoryProps & {
  before: string;
  start?: string;
  discover: (before: string, older: string) => void;
}) {
  const slot = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [messages, setMessages] = useState<Message[]>();
  const height = useRef(0);
  const prepend = useRef(!start);
  const { thread, scope, request } = source;
  useEffect(() => {
    const el = slot.current!;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries[entries.length - 1].isIntersecting;
        setNear(visible);
        if (!visible) {
          el.style.height = el.getBoundingClientRect().height + "px";
          setMessages(undefined);
        }
      },
      { root: viewport.current, rootMargin: "1200px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [viewport]);

  useEffect(() => {
    if (!near || messages) return;
    let disposed = false;
    void request<Pick<Transcript, "messages" | "scope" | "older">>({
      op: "chat",
      thread,
      scope,
      before,
      ...(media && { rich: true }),
    }).then((page) => {
      if (disposed || !page || page.scope !== scope) return;
      // When the live boundary advances by one turn the new page can overlap
      // the previous page. Stop at its cursor, or fill any remaining gap.
      const index = start ? page.messages.findIndex((m) => m.id?.startsWith(start + ":")) : -1;
      setMessages(index > 0 ? page.messages.slice(index) : page.messages);
      if (index < 0 && page.older) discover(before, page.older);
    });
    return () => {
      disposed = true;
    };
  }, [before, start, near, messages, media, thread, scope, request, discover, retry]);

  useLayoutEffect(() => {
    if (!messages) return;
    const el = slot.current!;
    el.style.height = "";
    function measure() {
      const rect = el.getBoundingClientRect();
      const old = height.current;
      height.current = rect.height;
      if ((!old && prepend.current) || rect.top + old <= viewport.current!.getBoundingClientRect().top + 1) {
        compensate(rect.height - old);
      }
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [messages, viewport, compensate]);

  return (
    <div ref={slot} className="history-page">
      {messages && <Messages messages={messages.filter((m) => !live.has(m.id))} source={source} />}
    </div>
  );
}

function History({ before, ...props }: HistoryProps & { before: string }) {
  const [cursors, setCursors] = useState([before]);
  if (cursors.at(-1) !== before) {
    const known = cursors.indexOf(before);
    setCursors(known < 0 ? [...cursors, before] : cursors.slice(0, known + 1));
  }
  const discover = useCallback((cursor: string, older: string) => {
    setCursors((current) => {
      const index = current.indexOf(cursor);
      if (index < 0 || current.includes(older)) return current;
      return [...current.slice(0, index), older, ...current.slice(index)];
    });
  }, []);
  return cursors.map((cursor, index) => (
    <HistoryPage key={cursor} before={cursor} start={cursors[index - 1]} discover={discover} {...props} />
  ));
}

export function Chat(props: ChatProps) {
  const { thread, control, media, history, request, back, revision, drafts } = props;
  const [data, setData] = useState<Transcript>();
  const [files, setFiles] = useState<{ paths: string[]; total: number }>();
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [originals] = useState(() => new Map<string, Blob>());
  const version = useRef<string | undefined>(undefined);
  const polling = useRef(1300);
  const { viewport, dock, followEnd, showJump, visible, handlers, compensate } = useChatScroll(!!files);
  const source = data && { scope: data.scope, thread: thread.id, originals, request };
  const update = useCallback(async () => {
    setLoading(true);
    const next = await request<Transcript | { unchanged: true }>({
      op: "chat",
      thread: thread.id,
      revision: version.current,
      ...(media && { rich: true }),
      ...(history && { before: "" }),
    });
    if (next && !("unchanged" in next)) {
      polling.current = next.run ? 1300 : 10000;
      version.current = next.revision;
      setData(next);
    }
    setLoading(false);
  }, [request, thread.id, media, history]);
  useEffect(() => {
    if (files || sending) return;
    let disposed = false;
    let timer: number;
    async function tick() {
      if (!document.hidden) await update();
      if (!disposed) timer = window.setTimeout(tick, polling.current);
    }
    void tick();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [files, sending, revision, refresh, update]);
  const allowed = !!data && (data.control ?? control) && !data.view_only;
  async function act(command: Command) {
    if (!data || sending || loading || !allowed) return false;
    setSending(true);
    const { attachments, progress, ...body } = command;
    const target = actionTarget(data, thread.id);
    try {
      const batch = attachments?.length ? crypto.randomUUID() : undefined;
      if (batch && attachments && !(await upload(request, target, attachments, batch, progress)))
        return false;
      const result = await request<{ accepted: boolean }>({ ...target, ...body, batch });
      if (result?.accepted && command.op !== "configure") followEnd();
      return !!result?.accepted;
    } finally {
      setSending(false);
    }
  }
  async function changes() {
    if (!data) return;
    setLoading(true);
    const result = await request<{ paths: string[]; total: number }>({
      op: "changes",
      thread: thread.id,
      scope: data.scope,
    });
    setFiles(result);
    setLoading(false);
  }
  if (files && data)
    return (
      <Changes
        files={files}
        back={() => setFiles(undefined)}
        read={(path) => request({ op: "diff", thread: thread.id, scope: data.scope, path })}
      />
    );
  return (
    <article className="remote-chat" aria-label={thread.title}>
      <ChatNavigation
        thread={thread}
        data={data}
        busy={loading || sending}
        back={back}
        changes={changes}
        refresh={() => {
          originals.clear();
          version.current = undefined;
          setRefresh((n) => n + 1);
        }}
        visible={visible}
      />
      <div className="remote-scroll" ref={viewport} tabIndex={0} {...handlers}>
        <div className="coding-exchange">
          {!data && <TaskStatus status="Loading chat…" />}
          {data?.older && source && (
            <History
              key={data.scope}
              before={data.older}
              live={new Set(data.messages.map((m) => m.id))}
              source={source}
              media={media}
              viewport={viewport}
              compensate={compensate}
              retry={revision + "/" + refresh}
            />
          )}
          {data && source && <Messages messages={data.messages} source={source} />}
          {data && !data.messages.length && !data.run && <p className="empty-chat">No messages yet</p>}
          {data && <TaskDetails data={data} allowed={allowed} busy={sending || loading} act={act} />}
        </div>
      </div>
      <div ref={dock} className="remote-actions">
        {showJump && (
          <button className="jump-latest" aria-label="Jump to latest" onClick={followEnd}>
            <ArrowDown size={20} />
          </button>
        )}
        {data &&
          (allowed ? (
            <Composer
              request={request}
              thread={thread.id}
              data={data}
              drafts={drafts}
              act={act}
              busy={sending || loading}
            />
          ) : (
            <p className="readonly">
              {thread.archived
                ? "Archived chat"
                : thread.parent_thread_id
                  ? "Continue in the parent chat"
                  : "View only"}
            </p>
          ))}
      </div>
    </article>
  );
}
