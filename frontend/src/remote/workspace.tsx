import { useCallback, useEffect, useRef, useState } from "react";
import {
  Archive,
  ChevronDown,
  CircleAlert,
  CornerDownRight,
  LoaderCircle,
  Settings,
  Pin,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { Input } from "../components/ui/input";
import { RemoteSettings } from "./settings";
import { ProjectIcon } from "../coding/project-appearance";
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
type Project = { id: string; name: string; icon?: string; icon_color?: string; items: Thread[] };
type Access = { control: boolean; media?: boolean };
type Listing = Access & { projects?: Omit<Project, "items">[]; chats: Thread[]; next?: number };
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
  current,
  query,
  select,
}: {
  project: Project;
  current?: string;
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
      <div key={item.id} className={current === item.id ? "coding-thread-row selected" : "coding-thread-row"}>
        <button
          aria-current={current === item.id ? "page" : undefined}
          className="thread-select"
          onClick={() => select(item)}
          aria-label={item.title}
        >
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
  current,
  request,
  select,
  revision,
  openSettings,
}: {
  openSettings: () => void;
  current?: string;
  request: Request;
  select: (thread: Thread, access: Access) => void;
} & Pick<Session, "revision">) {
  const [projects, setProjects] = useState<Project[]>();
  const [access, setAccess] = useState<Access>({ control: false });
  const [search, setSearch] = useState<string | null>(null);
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
      setAccess({ control: data.control, media: data.media });
      setProjects([...groups.values()]);
    }
    void load().finally(() => {
      if (!disposed) setSyncing(false);
    });
    return () => {
      disposed = true;
    };
  }, [request, revision, refresh]);
  const query = search?.trim().toLowerCase() ?? "";
  const shown = projects?.filter(
    (p) => p.name.toLowerCase().includes(query) || p.items.some((t) => t.title.toLowerCase().includes(query)),
  );
  return (
    <aside className="coding-sidebar" aria-label="Projects sidebar">
      <div className="sidebar-scroll">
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
            className="icon-button"
            onClick={() => {
              setSyncing(true);
              setRefresh((n) => n + 1);
            }}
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
          <ProjectGroup
            key={project.id}
            current={current}
            project={project}
            query={query}
            select={(item) => select(item, access)}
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
        <InstallBanner />
        <button onClick={openSettings}>
          <Settings size={17} />
          Settings
        </button>
      </div>
    </aside>
  );
}

const approvalsKey = "wavefunction.remote.approvals";
function approvalAlertsEnabled() {
  try {
    return Notification.permission === "granted" && localStorage.getItem(approvalsKey) === "on";
  } catch {
    return false;
  }
}

export function Workspace({ rpc, once, exit, paused, revision }: Session) {
  const [selected, setSelected] = useState<{ thread: Thread } & Access>();
  const [error, setError] = useState("");
  const [settings, setSettings] = useState(false);
  const [alerts, setAlerts] = useState(approvalAlertsEnabled);
  const cursor = useRef("");
  // Sidebar and chat can refresh together. The encrypted channel accepts one
  // outstanding request at a time, so send them in order, once each.
  const pending = useRef(Promise.resolve());
  const [listRefresh, setListRefresh] = useState(0);
  const [drafts] = useState(() => new Map<string, string>());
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
      return result as T;
    },
    [rpc],
  );
  useEffect(() => {
    try {
      localStorage.setItem(approvalsKey, alerts ? "on" : "off");
    } catch {
      /* Current session only. */
    }
    if (!alerts) {
      cursor.current = "";
      return;
    }
    if (paused) return;
    let disposed = false;
    let timer: number;
    async function check() {
      const page = await request<{ cursor: string; items: { kind: string; thread: string }[] }>({
        op: "notifications",
        revision: cursor.current,
      });
      if (disposed) return;
      if (page) {
        cursor.current = page.cursor;
        if (page.items.some((item) => item.kind === "approval")) {
          const options = { body: "A task needs your approval.", tag: "wavefunction-approval" };
          try {
            const registration = await navigator.serviceWorker?.getRegistration();
            if (disposed) return;
            if (registration) await registration.showNotification("Wavefunction", options);
            else new Notification("Wavefunction", options);
          } catch {
            /* The permission may have been revoked. */
          }
        }
      }
      if (!disposed) timer = window.setTimeout(check, 5000);
    }
    void check();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [alerts, paused, request]);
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
        <div className="remote-panes" inert={settings}>
          <Projects
            current={selected?.thread.id}
            request={request}
            revision={revision + listRefresh}
            openSettings={() => setSettings(true)}
            select={(thread, access) => {
              setSelected({ thread, ...access });
              setError("");
            }}
          />
          {selected ? (
            <div className="remote-detail">
              <Chat
                key={selected.thread.id}
                {...selected}
                request={request}
                revision={revision}
                drafts={drafts}
                back={() => {
                  setSelected(undefined);
                  setListRefresh((n) => n + 1);
                  setError("");
                }}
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
