import { useCallback, useEffect, useRef, useState } from "react";
import { Settings, RefreshCw, Search, X } from "lucide-react";
import { ProjectGroup, type Project } from "./sidebar";
import { useNotifications } from "./notifications";
import { usePull, useSwipeBack } from "./gestures";
import { Input } from "../components/ui/input";
import { RemoteSettings } from "./settings";
import { Chat } from "./chat";
import { InstallBanner } from "./install";
import "../index.css";
import "../coding/coding.css";
import "../coding/sidebar.css";
import "../coding/markdown.css";
import "./remote.css";

export type Thread = {
  id: string;
  project_id?: string;
  project?: string;
  title: string;
  pinned?: boolean;
  archived: boolean;
  helper?: boolean;
  parent_thread_id?: string;
  status?: string;
};
type Access = { control: boolean; media?: boolean; history?: boolean };
type Listing = Access & { projects?: Omit<Project, "items">[]; chats: Thread[]; next?: number };
export type Request = <T>(message: Record<string, unknown>) => Promise<T | undefined>;
export type Resume = { current?: string; drafts: Map<string, string>; interrupted?: boolean };
export type Session = {
  resume?: Resume;
  onSelect?: (id?: string) => void;
  once: boolean;
  exit: () => void;
  rpc: (message: Record<string, unknown>) => Promise<{ error?: string } | undefined>;
  paused: boolean;
  revision: number;
};

function useProjects(request: Request, revision: number, visible: boolean, refresh: number) {
  const [projects, setProjects] = useState<Project[]>();
  const [access, setAccess] = useState<Access>({ control: false });

  const [syncing, setSyncing] = useState(true);
  const loaded = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!visible && refresh === loaded.current) return;
    let disposed = false;
    let timer: number;
    let delay = 4000;
    async function tick() {
      if (!document.hidden) await load();
      if (disposed) return;
      setSyncing(false);
      if (visible) timer = window.setTimeout(tick, delay);
    }
    async function load() {
      const groups = new Map<string, Project>();
      const threads = new Map<string, Thread>();
      let offset: number | undefined;
      let data: Listing | undefined;
      do {
        data = await request<Listing>({ op: "list", offset });
        if (!data || disposed) return;
        for (const project of data.projects ?? []) groups.set(project.id, { ...project, items: [] });
        for (const thread of data.chats) threads.set(thread.id, thread);
        offset = data.next;
      } while (offset);
      for (const thread of threads.values()) {
        const id = thread.project_id ?? thread.project ?? "";
        if (!groups.has(id)) groups.set(id, { id, name: thread.project || "Unassigned", items: [] });
        groups.get(id)!.items.push(thread);
      }
      delay = [...threads.values()].some(
        (t) => t.status === "running" || t.status === "queued" || t.status?.startsWith("waiting"),
      )
        ? 4000
        : 25000;
      loaded.current = refresh;
      setAccess({ control: data.control, media: data.media, history: data.history });
      setProjects([...groups.values()]);
    }
    void tick();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [request, revision, refresh, visible]);
  return { projects, access, syncing, setSyncing };
}

function Projects({
  current,
  projects,
  select,
  syncing,
  onRefresh,
  openSettings,
}: {
  current?: string;
  projects?: Project[];
  select: (item: Thread) => void;
  syncing: boolean;
  onRefresh: () => void;
  openSettings: () => void;
}) {
  const [search, setSearch] = useState<string | null>(null);
  const pull = usePull(onRefresh);
  const query = search?.trim().toLowerCase() ?? "";
  const shown = projects?.filter(
    (p) => p.name.toLowerCase().includes(query) || p.items.some((t) => t.title.toLowerCase().includes(query)),
  );
  return (
    <aside className="coding-sidebar" aria-label="Projects sidebar">
      <div className="sidebar-scroll" {...pull.handlers}>
        {(pull.ready || (syncing && projects)) && (
          <div role="status" className="pull-label">
            {syncing ? "Refreshing…" : "Release to refresh"}
          </div>
        )}
        <div className="sidebar-section sidebar-projects-heading">
          <h1>Projects</h1>
          <button
            aria-label="Search"
            aria-expanded={search !== null}
            className="icon-button"
            onClick={() => setSearch(search === null ? "" : null)}
          >
            <Search size={17} />
          </button>
          <button
            aria-label="Refresh projects"
            disabled={syncing}
            className="icon-button refresh-projects"
            onClick={onRefresh}
          >
            <RefreshCw className={syncing ? "animate-spin" : ""} size={16} />
          </button>
        </div>
        {search !== null && (
          <div className="search-box relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              autoFocus
              type="search"
              className="h-10 pr-9 pl-9"
              aria-label="Search projects and chats"
              placeholder="Search projects and chats"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") setSearch(null);
              }}
            />
            {search && (
              <button
                type="button"
                className="icon-button"
                aria-label="Clear search"
                onClick={() => setSearch("")}
              >
                <X size={15} />
              </button>
            )}
          </div>
        )}
        {shown?.map((project) => (
          <ProjectGroup key={project.id} current={current} project={project} query={query} select={select} />
        ))}
        {shown && !shown.length && (
          <p className="empty-project">{query ? "No matching chats" : "No projects yet"}</p>
        )}
        {!projects && syncing && (
          <p role="status" className="connecting">
            Loading projects…
          </p>
        )}
      </div>
      <div className="sidebar-bottom">
        <InstallBanner />
        <button onClick={openSettings}>
          <Settings size={17} />
          Settings
        </button>
      </div>
    </aside>
  );
}

const wide = window.matchMedia("(min-width: 600px)");
export function Workspace({ rpc, once, exit, paused, revision, resume, onSelect }: Session) {
  const [memory] = useState<Resume>(() => resume ?? { drafts: new Map() });
  const [selected, setSelected] = useState(memory.current);
  const [error, setError] = useState(
    memory.interrupted ? "Connection interrupted. Check the chat before trying again." : "",
  );
  const [settings, setSettings] = useState(false);
  const [split, setSplit] = useState(wide.matches);
  useEffect(() => {
    const resize = () => setSplit(wide.matches);
    wide.addEventListener("change", resize);
    return () => wide.removeEventListener("change", resize);
  }, []);
  // Sidebar and chat can refresh together. The encrypted channel accepts one
  // outstanding request at a time, so send them in order, once each.
  const pending = useRef(Promise.resolve());
  const [listRefresh, setListRefresh] = useState(0);

  const request = useCallback(
    async <T,>(message: Record<string, unknown>) => {
      const reply = pending.current.then(() => rpc(message));
      pending.current = reply.then(
        () => undefined,
        () => undefined,
      );
      const result = await reply;
      if (result?.error) {
        if (message.op !== "file") setError(result.error);
        return;
      }
      // Don't leave a newly started task on the idle sidebar cadence.
      if (
        wide.matches &&
        result &&
        "accepted" in result &&
        result.accepted &&
        (message.op === "send" || message.op === "steer")
      ) {
        setListRefresh((n) => n + 1);
      }
      return result as T;
    },
    [rpc],
  );
  const { projects, access, syncing, setSyncing } = useProjects(
    request,
    revision,
    !paused && !settings && (split || !selected),
    listRefresh,
  );
  const thread = projects?.flatMap((project) => project.items).find((item) => item.id === selected);
  const open = useCallback(
    (id?: string) => {
      onSelect?.(id);
      setSelected(id);
      setSettings(false);
      setError("");
    },
    [onSelect],
  );
  const notifyChat = useCallback(
    (id: string) => {
      open(id);
      setListRefresh((n) => n + 1);
    },
    [open],
  );
  const { alerts, setAlerts } = useNotifications(request, paused, notifyChat);
  function back() {
    open();
    if (split) setListRefresh((n) => n + 1);
  }
  const swipe = useSwipeBack(() => {
    if (settings) setSettings(false);
    else if (!split && selected) back();
  });
  return (
    <>
      <div className="remote-screen" inert={paused} {...swipe}>
        {error && (
          <div role="alert" className="remote-error">
            {error}
            <button aria-label="Dismiss" onClick={() => setError("")}>
              <X size={16} />
            </button>
          </div>
        )}
        <div className="remote-panes" inert={settings}>
          <Projects
            current={thread?.id}
            projects={projects}
            syncing={syncing}
            onRefresh={() => {
              if (!syncing) {
                setSyncing(true);
                setListRefresh((n) => n + 1);
              }
            }}
            openSettings={() => setSettings(true)}
            select={(item) => open(item.id)}
          />
          {thread ? (
            <div className="remote-detail">
              <Chat
                key={thread.id}
                thread={thread}
                {...access}
                request={request}
                revision={revision}
                drafts={memory.drafts}
                back={back}
              />
            </div>
          ) : (
            <div className="remote-empty">
              <img src="/mark.svg" alt="" width="52" height="52" />
              Select a chat
            </div>
          )}
        </div>
        {settings && (
          <RemoteSettings
            alerts={alerts}
            setAlerts={setAlerts}
            back={() => setSettings(false)}
            once={once}
            exit={exit}
          />
        )}
      </div>
      {paused && (
        <div className="reconnect">
          <p role="status" className="connecting">
            Reconnecting…
          </p>
          <button onClick={exit}>Disconnect</button>
        </div>
      )}
    </>
  );
}
