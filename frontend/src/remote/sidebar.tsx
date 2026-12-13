import { useState } from "react";
import {
  Archive,
  CircleAlert,
  CornerDownRight,
  Ellipsis,
  LoaderCircle,
  MessagesSquare,
  Pin,
  Workflow,
} from "lucide-react";
import { ProjectIcon } from "../coding/project-appearance";
import type { Thread } from "./workspace";

export type Project = { id: string; name: string; icon?: string; icon_color?: string; items: Thread[] };

function active(chat: Thread) {
  return chat.status === "running" || chat.status === "queued" || !!chat.status?.startsWith("waiting");
}

function group(items: Thread[]) {
  const byId = new Map(items.map((chat) => [chat.id, chat]));
  const children = new Map<string, Thread[]>();
  for (const chat of items) {
    const parent = chat.parent_thread_id && byId.has(chat.parent_thread_id) ? chat.parent_thread_id : "";
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent)!.push(chat);
  }
  function ancestors(matches: Thread[]) {
    const ids = new Set<string>();
    for (const match of matches) {
      let chat: Thread | undefined = match;
      while (chat && !ids.has(chat.id)) {
        ids.add(chat.id);
        chat = byId.get(chat.parent_thread_id ?? "");
      }
    }
    return ids;
  }
  return { children, ancestors };
}

function classify(project: Project, current: string | undefined, query: string) {
  // The desktop can archive one helper independently of its parent. Classify
  // the whole branch before search can remove an ancestor from the results.
  const { items } = project;
  const { children, ancestors } = group(items);
  const archived = new Set<string>();
  const pending = items.filter((chat) => chat.archived);
  while (pending.length) {
    const chat = pending.pop()!;
    if (archived.has(chat.id)) continue;
    archived.add(chat.id);
    pending.push(...(children.get(chat.id) ?? []));
  }
  const viewing = ancestors(items.filter((chat) => chat.id === current));
  const matches = project.name.toLowerCase().includes(query)
    ? items
    : items.filter((chat) => chat.title.toLowerCase().includes(query));
  const history = ancestors(matches.filter((chat) => archived.has(chat.id)));
  const normal = ancestors(matches.filter((chat) => !archived.has(chat.id) || viewing.has(chat.id)));
  return {
    normal: items.filter((chat) => normal.has(chat.id)),
    history: items.filter((chat) => history.has(chat.id)),
  };
}

function rows(items: Thread[], current: string | undefined, expanded: Set<string>, showAll: boolean) {
  const { children, ancestors } = group(items);
  const visible = ancestors(items.filter((chat) => active(chat) || chat.pinned || chat.id === current));
  const result: { chat: Thread; depth: number; past: boolean }[] = [];
  const pending = (children.get("") ?? []).map((chat) => ({ chat, depth: 0 })).reverse();
  while (pending.length) {
    const { chat, depth } = pending.pop()!;
    const helpers = children.get(chat.id) ?? [];
    const past = !showAll && helpers.some((child) => !visible.has(child.id));
    result.push({ chat, depth, past });
    for (let i = helpers.length - 1; i >= 0; i--) {
      const child = helpers[i];
      if (!past || visible.has(child.id) || expanded.has(chat.id))
        pending.push({ chat: child, depth: depth + 1 });
    }
  }
  return result;
}

export function ProjectGroup({
  project,
  current,
  query,
  select,
}: {
  project: Project;
  current?: string;
  query: string;
  select: (chat: Thread) => void;
}) {
  const [archive, setArchive] = useState(false);
  const [menu, setMenu] = useState(false);
  const [expanded, setExpanded] = useState(new Set<string>());
  const { normal, history } = classify(project, current, query);
  const inArchive = archive && history.length > 0;
  const shown = rows(inArchive ? history : normal, current, expanded, inArchive || !!query);
  function toggle(id: string) {
    const next = new Set(expanded);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setExpanded(next);
  }
  return (
    <section className="sidebar-project">
      <div className="project-group">
        <h2>
          <ProjectIcon icon={project.icon} color={project.icon_color} className="project-icon" />
          <span className="truncate">{project.name}</span>
          {inArchive && <Archive size={15} aria-label="Archived" />}
        </h2>
        {!!history.length && (
          <div
            className="archive-menu"
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) setMenu(false);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") setMenu(false);
            }}
          >
            <button
              className="icon-button"
              aria-label={"Project menu for " + project.name}
              aria-expanded={menu}
              onClick={(event) => {
                event.currentTarget.focus();
                setMenu(!menu);
              }}
            >
              <Ellipsis size={18} />
            </button>
            {menu && (
              <button
                className="archive-toggle"
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => {
                  setArchive(!inArchive);
                  setMenu(false);
                }}
              >
                {inArchive ? <MessagesSquare size={16} /> : <Archive size={16} />}
                {inArchive ? "Show active" : "Show archived"}
              </button>
            )}
          </div>
        )}
      </div>
      <div className="sidebar-project-chats">
        {shown.map(({ chat, depth, past }) => (
          <div
            key={chat.id}
            data-depth={Math.min(depth, 4)}
            className={current === chat.id ? "coding-thread-row selected" : "coding-thread-row"}
          >
            <button
              aria-current={current === chat.id ? "page" : undefined}
              className="thread-select"
              onClick={() => select(chat)}
              aria-label={chat.title}
            >
              {chat.helper && <CornerDownRight className="thread-branch" />}
              <span className="thread-title">{chat.title}</span>
              <span className="thread-status">
                {chat.status?.startsWith("waiting") ? (
                  <CircleAlert className="thread-needs-input size-4" aria-label="Needs your input" />
                ) : active(chat) ? (
                  <LoaderCircle className="size-4 animate-spin" aria-label="Chat running" />
                ) : chat.pinned ? (
                  <Pin className="size-3.5" />
                ) : null}
              </span>
            </button>
            {past && (
              <button
                className="icon-button past-helpers"
                aria-label={(expanded.has(chat.id) ? "Hide" : "Show") + " past helpers for " + chat.title}
                aria-expanded={expanded.has(chat.id)}
                onClick={() => toggle(chat.id)}
              >
                <Workflow size={16} />
              </button>
            )}
          </div>
        ))}
        {!shown.length && (
          <p className="empty-project">{history.length ? "No active chats" : "No chats yet"}</p>
        )}
      </div>
    </section>
  );
}
