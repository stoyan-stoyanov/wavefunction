import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  X,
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
import { Attachment, Computer, type ChatFile } from "./media";
import type { Request, Thread } from "./workspace";

type Message = {
  role: "user" | "assistant" | "stream" | "status" | "compaction" | "media";
  text: string;
  files?: ChatFile[];
};
type QuestionGroup = { id: string; questions: { id: string; title: string; options: { label: string }[] }[] };
type Transcript = {
  revision: string;
  scope: string;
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
};
type Command = { op: "send" | "steer" | "stop" | "answer"; text?: string; answers?: Record<string, string> };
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

type ComposerProps = {
  request: Request;
  data: Transcript;
  act: Act;
  busy: boolean;
  drafts: Map<string, string>;
  thread: string;
};

function Composer({ data, act, busy, drafts, thread, request }: ComposerProps) {
  const [draft, setDraft] = useState(drafts.get(thread) ?? "");
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const available = !data.run || (data.remote && data.status === "running");
  const action = data.run ? "Steer" : "Send";
  function edit(value: string) {
    setDraft(value);
    if (value) drafts.set(thread, value);
    else drafts.delete(thread);
  }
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
  async function submit() {
    if (!draft.trim() || busy || !available) return;
    if ((await act({ op: data.run ? "steer" : "send", text: draft })) && drafts.get(thread) === draft) {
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
            <span className="model-selector truncate">{data.model}</span>
            <span className="composer-chip">
              {data.chat_only ? (
                "Chat"
              ) : data.mode === "plan" ? (
                <>
                  <ListChecks size={14} />
                  Plan
                </>
              ) : (
                <>
                  <Code size={14} />
                  Code
                </>
              )}
            </span>
            <span className="flex-1" />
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

function useChatScroll(showingFiles: boolean) {
  const viewport = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const previous = useRef(0);
  const touchY = useRef(0);
  const [visible, setVisible] = useState(false);
  const [showJump, setShowJump] = useState(false);

  function updateJump(gap: number, height: number) {
    if (gap <= 128) setShowJump(false);
    else if (gap > Math.min(360, Math.max(200, height * 0.55))) setShowJump(true);
  }

  // Keep the last message in sight as the composer or keyboard resizes.
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      if (follow.current) el.scrollTop = el.scrollHeight;
      updateJump(el.scrollHeight - el.clientHeight - el.scrollTop, el.clientHeight);
      previous.current = el.scrollTop;
    });
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, [showingFiles]);

  function onScroll() {
    const el = viewport.current;
    if (!el) return;
    const end = el.scrollHeight - el.clientHeight;
    const top = Math.max(0, Math.min(el.scrollTop, end));
    const delta = top - previous.current;
    follow.current = end - top <= 128;
    updateJump(end - top, el.clientHeight);
    if (end - top <= 1 && end > 0) setVisible(false);
    else if (delta) setVisible(delta < 0);
    previous.current = top;
  }

  // A short chat has no scroll events. A pull or wheel gesture still works.
  function gesture(distance: number) {
    const el = viewport.current;
    if (el && el.scrollTop <= 0 && distance) setVisible(distance < 0);
  }

  return {
    viewport,
    showJump,
    followEnd() {
      follow.current = true;
      const el = viewport.current;
      if (el) el.scrollTop = el.scrollHeight;
      setShowJump(false);
      setVisible(false);
    },
    visible,
    handlers: {
      onScroll,
      onWheel: (event: React.WheelEvent) => gesture(event.deltaY),
      onTouchStart: (event: React.TouchEvent) => {
        touchY.current = event.touches[0].clientY;
      },
      onTouchMove: (event: React.TouchEvent) => {
        const y = event.touches[0].clientY;
        if (Math.abs(touchY.current - y) < 10) return;
        gesture(touchY.current - y);
        touchY.current = y;
      },
      onKeyDown: (event: React.KeyboardEvent) => {
        if (event.key === "ArrowUp" || event.key === "PageUp" || event.key === "Home") setVisible(true);
        if (event.key === "ArrowDown" || event.key === "PageDown" || event.key === "End") setVisible(false);
      },
    },
  };
}

export function Chat({ thread, control, media, request, back, revision, drafts }: ChatProps) {
  const [data, setData] = useState<Transcript>();
  const [files, setFiles] = useState<{ paths: string[]; total: number }>();
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const version = useRef<string | undefined>(undefined);
  const polling = useRef(1300);
  const { viewport, followEnd, showJump, visible, handlers } = useChatScroll(!!files);
  const update = useCallback(async () => {
    setLoading(true);
    const next = await request<Transcript | { unchanged: true }>({
      op: "chat",
      thread: thread.id,
      revision: version.current,
      ...(media && { rich: true }),
    });
    if (next && !("unchanged" in next)) {
      polling.current = next.run ? 1300 : 10000;
      version.current = next.revision;
      setData(next);
    }
    setLoading(false);
  }, [request, thread.id, media]);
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
    const result = await request<{ accepted: boolean }>({
      ...command,
      thread: thread.id,
      scope: data.scope,
      run: data.run || data.latest,
      sequence: data.sequence ?? 0,
    });
    setSending(false);
    if (result?.accepted) followEnd();
    return !!result?.accepted;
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
        refresh={() => setRefresh((n) => n + 1)}
        visible={visible}
      />
      <div className="remote-scroll" ref={viewport} tabIndex={0} {...handlers}>
        <div className="coding-exchange">
          {!data && <TaskStatus status="Loading chat…" />}
          {data?.messages.map((message, i) => (
            <Fragment key={i}>
              {message.role !== "media" && <Turn role={message.role} text={message.text} />}
              {message.files?.map((file) => (
                <Attachment
                  key={file.id}
                  file={file}
                  request={request}
                  thread={thread.id}
                  scope={data.scope}
                />
              ))}
            </Fragment>
          ))}
          {data && !data.messages.length && !data.run && <p className="empty-chat">No messages yet</p>}
          {data && <Activity data={data} />}
          {data?.findings.map((finding, i) => (
            <details className="approval-card" key={i}>
              <summary>
                Open Bot Police · {finding.severity} · {finding.title}
              </summary>
              <p>{finding.summary}</p>
            </details>
          ))}
          {data && (
            <Questions
              key={data.run + ":" + data.sequence}
              data={data}
              act={act}
              allowed={allowed}
              busy={sending || loading}
            />
          )}
        </div>
      </div>
      <div className="remote-actions">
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
            <p className="readonly">View only</p>
          ))}
      </div>
    </article>
  );
}
