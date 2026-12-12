import { useCallback, useEffect, useRef, useState } from "react";
import {
  Archive,
  ChevronDown,
  CircleAlert,
  CornerDownRight,
  LoaderCircle,
  Lock,
  LogOut,
  Pin,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { ProjectIcon } from "../coding/project-appearance";
import { Chat } from "./chat";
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
type Project = { id: string; name: string; icon?: string; icon_color?: string; items: Thread[] };
type Listing = { projects?: Omit<Project, "items">[]; chats: Thread[]; control: boolean; next?: number };
export type Request = <T>(message: Record<string, unknown>) => Promise<T | undefined>;
export type Session = {
  once: boolean;
  exit: () => void;
  rpc: (message: Record<string, unknown>) => Promise<{ error?: string } | undefined>;
  paused: boolean;
  revision: number;
};

function ProjectGroup({
  project,
  query,
  select,
}: {
  project: Project;
  query: string;
  select: (item: Thread) => void;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const visible = project.name.toLowerCase().includes(query)
    ? project.items
    : project.items.filter((item) => item.title.toLowerCase().includes(query));
  if (query && !visible.length && !project.name.toLowerCase().includes(query)) return null;
  const expanded = !!query || !collapsed;
  function rows(archived: boolean) {
    const items = visible.filter((item) => !!item.archived === archived);
    const ids = new Set(items.map((item) => item.id));
    const children = new Map<string, Thread[]>();
    for (const item of items) {
      const parent = item.parent_thread_id && ids.has(item.parent_thread_id) ? item.parent_thread_id : "";
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent)!.push(item);
    }
    const ordered: Thread[] = [];
    function append(id: string) {
      for (const item of children.get(id) ?? []) {
        ordered.push(item);
        append(item.id);
      }
    }
    append("");
    return ordered.map((item) => (
      <div key={item.id} className="coding-thread-row">
        <button className="thread-select" onClick={() => select(item)} aria-label={item.title}>
          {item.helper && <CornerDownRight className="thread-branch" />}
          <span className="thread-title">{item.title}</span>
          <span className="thread-status">
            {item.status?.startsWith("waiting") ? (
              <CircleAlert className="thread-needs-input size-4" aria-label="Needs your input" />
            ) : item.status === "running" || item.status === "queued" ? (
              <LoaderCircle className="size-4 animate-spin" aria-label="Chat running" />
            ) : item.pinned ? (
              <Pin className="size-3.5" />
            ) : null}
          </span>
        </button>
      </div>
    ));
  }
  const active = rows(false);
  const archived = rows(true);
  return (
    <section className="sidebar-project">
      <h2 className="project-group">
        <button aria-expanded={expanded} onClick={() => setCollapsed(!collapsed)}>
          <ChevronDown className={expanded ? "project-chevron" : "project-chevron -rotate-90"} />
          <ProjectIcon icon={project.icon} color={project.icon_color} className="project-icon" />
          <span className="truncate">{project.name}</span>
        </button>
      </h2>
      {expanded && (
        <div className="sidebar-project-chats">
          {active}
          {!visible.length && <p className="empty-project">No chats yet</p>}
          {!!archived.length && (
            <details open={query ? true : undefined}>
              <summary>
                <Archive size={14} />
                Archived chats
              </summary>
              {archived}
            </details>
          )}
        </div>
      )}
    </section>
  );
}

function Projects({
  request,
  select,
  revision,
  once,
  exit,
}: {
  request: Request;
  select: (thread: Thread, control: boolean) => void;
} & Pick<Session, "revision" | "once" | "exit">) {
  const [projects, setProjects] = useState<Project[]>();
  const [allowed, setAllowed] = useState(false);
  const [search, setSearch] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [syncing, setSyncing] = useState(true);
  useEffect(() => {
    let disposed = false;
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
      setAllowed(data.control);
      setProjects([...groups.values()]);
    }
    void load().finally(() => {
      if (!disposed) setSyncing(false);
    });
    return () => {
      disposed = true;
    };
  }, [request, revision, refresh]);
  const query = search.trim().toLowerCase();
  const shown = projects?.filter(
    (p) => p.name.toLowerCase().includes(query) || p.items.some((t) => t.title.toLowerCase().includes(query)),
  );
  return (
    <aside className="coding-sidebar" aria-label="Projects sidebar">
      <div className="sidebar-scroll">
        <div className="sidebar-section sidebar-projects-heading">
          <h1>Projects</h1>
          <button
            aria-label="Refresh"
            disabled={syncing}
            className="icon-button"
            onClick={() => {
              setSyncing(true);
              setRefresh((n) => n + 1);
            }}
          >
            <RefreshCw className={syncing ? "animate-spin" : ""} size={16} />
          </button>
        </div>
        <div className="search-box">
          <Search size={16} />
          <input
            type="search"
            aria-label="Search projects and chats"
            placeholder="Search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {search && (
            <button aria-label="Clear search" onClick={() => setSearch("")}>
              <X size={15} />
            </button>
          )}
        </div>
        {shown?.map((project) => (
          <ProjectGroup
            key={project.id}
            project={project}
            query={query}
            select={(item) => select(item, allowed)}
          />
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
        <button onClick={exit}>
          {once ? <LogOut /> : <Lock />}
          {once ? "Disconnect" : "Lock"}
        </button>
      </div>
    </aside>
  );
}

export function Workspace({ rpc, once, exit, paused, revision }: Session) {
  const [selected, setSelected] = useState<{ thread: Thread; control: boolean }>();
  const [error, setError] = useState("");
  const pending = useRef(false);
  const [drafts] = useState(() => new Map<string, string>());
  const request = useCallback(
    async <T,>(message: Record<string, unknown>) => {
      if (pending.current) return;
      pending.current = true;
      try {
        const result = await rpc(message);
        if (result?.error) {
          setError(result.error);
          return;
        }
        return result as T;
      } finally {
        pending.current = false;
      }
    },
    [rpc],
  );
  return (
    <>
      <div className="remote-screen" inert={paused}>
        {error && (
          <div role="alert" className="remote-error">
            {error}
            <button aria-label="Dismiss" onClick={() => setError("")}>
              <X size={16} />
            </button>
          </div>
        )}
        {selected ? (
          <Chat
            key={selected.thread.id}
            {...selected}
            request={request}
            revision={revision}
            drafts={drafts}
            back={() => {
              setSelected(undefined);
              setError("");
            }}
            exit={exit}
            once={once}
          />
        ) : (
          <Projects
            request={request}
            revision={revision}
            once={once}
            exit={exit}
            select={(thread, control) => {
              setSelected({ thread, control });
              setError("");
            }}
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
