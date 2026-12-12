import { node, button } from "./app.js";

// One outstanding command. Never resend a mutation on reconnect. A late poll
// may update its own chat only while that same screen is mounted.
export async function workspace(main, rpc, active) {
  const drafts = new Map();
  let page = 0,
    busy = false;
  const error = node("p", "", "notice");
  error.setAttribute("role", "alert");
  const screen = node("section");
  main.replaceChildren(error, screen);
  async function request(message) {
    if (busy || !active()) return;
    busy = true;
    error.hidden = true;
    const buttons = screen.querySelectorAll("button:enabled");
    for (const b of buttons) b.disabled = true;
    try {
      const response = await rpc(message);
      if (!active()) return;
      if (response.error) {
        error.textContent = response.error;
        error.hidden = false;
        return;
      }
      return response;
    } finally {
      busy = false;
      for (const b of buttons) b.disabled = false;
    }
  }
  const index = async (first = false) => {
    if (busy) return;
    page++;
    screen.replaceChildren(node("p", "Loading projects…", "connecting"));
    const projects = new Map(),
      chats = new Map();
    let data, offset;
    do {
      data = await request({ op: "list", offset });
      if (!data) return;
      for (const project of data.projects ?? [])
        projects.set(project.id, { name: project.name, items: [] });
      for (const item of data.chats) chats.set(item.id, item);
      offset = data.next;
    } while (offset);
    for (const item of chats.values()) {
      const key = item.project_id ?? item.project ?? "";
      if (!projects.has(key))
        projects.set(key, { name: item.project || "Unassigned", items: [] });
      projects.get(key).items.push(item);
    }
    const only = chats.values().next().value;
    if (
      first === true &&
      chats.size === 1 &&
      projects.size === 1 &&
      !only.archived
    )
      return chat(only, data.control);
    const header = node("div", "", "bar");
    header.append(node("h1", "Projects"), button("Refresh", index));
    screen.replaceChildren(
      header,
      node("small", data.control ? "Control · File tools only" : "View only"),
    );
    if (!projects.size)
      screen.append(
        node(
          "p",
          "Create a project or chat on your computer, then refresh.",
          "notice",
        ),
      );
    for (const project of projects.values()) {
      const group = node("section", "", "project");
      group.append(node("h2", project.name));
      if (!project.items.length) group.append(node("small", "No chats yet"));
      const archive = node("details");
      archive.append(node("summary", "Archived chats"));
      for (const item of project.items) {
        const b = button(item.title, () => chat(item, data.control), "row");
        if (item.helper) b.prepend(node("small", "Helper"));
        (item.archived ? archive : group).append(b);
      }
      if (archive.childElementCount > 1) group.append(archive);
      screen.append(group);
    }
    window.scrollTo(0, 0);
  };
  async function chat(item, allowed) {
    if (busy) return;
    let control = false;
    const view = ++page;
    const thread = item.id;
    const bar = node("div", "", "bar"),
      status = node("small", "Loading chat…"),
      history = node("div", "", "thread"),
      warnings = node("aside");
    const form = node("div", "", "composer"),
      questions = node("section");
    const text = node("textarea");
    text.maxLength = 12000;
    text.setAttribute("aria-label", "Message");
    text.value = drafts.get(thread) || "";
    text.oninput = () => drafts.set(thread, text.value);
    const buttons = node("div", "", "bar");
    const send = button("Send", submit, "primary");
    const stop = button("Stop", () => act({ op: "stop", run: current.run }));
    buttons.append(stop, send);
    form.append(text, buttons);
    const showChanges = button("Changes", changes);
    showChanges.hidden = true;
    bar.append(
      button("‹ Projects", index),
      button("Refresh", update),
      showChanges,
    );
    screen.replaceChildren(
      bar,
      node("h2", item.title),
      status,
      warnings,
      history,
      questions,
      form,
    );
    let current,
      timer,
      questionKey,
      dirty = true;
    form.hidden = true;
    async function redraw() {
      const data = await request({
        op: "chat",
        thread,
        revision: current?.revision,
      });
      if (!data || data.unchanged || view !== page) return;
      const follow =
        !current ||
        document.documentElement.scrollHeight - window.scrollY - innerHeight <
          100;
      current = data;
      control = (data.control ?? allowed) && !data.view_only;
      showChanges.hidden = Boolean(data.view_only);
      status.textContent = [
        data.mode === "plan"
          ? "Plan"
          : data.mode === "full"
            ? "Full Access"
            : "Code",
        data.status.replaceAll("_", " "),
        !control
          ? "View only"
          : data.run && !data.remote
            ? "Desktop task · steering unavailable"
            : "File tools only",
      ].join(" · ");
      history.replaceChildren(
        ...data.messages.map((m) => node("p", m.text, m.role)),
      );
      warnings.replaceChildren(
        ...data.findings.map((f) => {
          const detail = node("details", "", "notice");
          detail.append(
            node(
              "summary",
              "Open Bot Police · " + f.severity + " · " + f.title,
            ),
            node("p", f.summary),
          );
          return detail;
        }),
      );
      const key = JSON.stringify([data.run, data.sequence, control]);
      if (key !== questionKey) {
        questionKey = key;
        questions.replaceChildren();
        const inputs = new Map();
        for (const group of data.questions)
          for (const q of group.questions) {
            const label = node("label", q.title);
            if (q.options.length)
              label.append(
                node("small", q.options.map((opt) => opt.label).join(" · ")),
              );
            if (control && data.remote) {
              const answer = node("input");
              answer.maxLength = 4000;
              label.append(answer);
              inputs.set(group.id + ":" + q.id, answer);
            }
            questions.append(label);
          }
        if (inputs.size)
          questions.append(
            button(
              "Send answers",
              () =>
                act({
                  op: "answer",
                  run: data.run,
                  sequence: data.sequence,
                  answers: Object.fromEntries(
                    Array.from(inputs, ([k, input]) => [k, input.value]),
                  ),
                }),
              "primary",
            ),
          );
      }
      form.hidden = !control;
      stop.hidden = !data.run;
      send.hidden = text.hidden =
        !!data.run && (!data.remote || data.status !== "running");
      send.textContent = data.run ? "Steer" : "Send";
      dirty = false;
      if (follow) window.scrollTo(0, document.body.scrollHeight);
    }
    async function update() {
      if (!active() || view !== page || busy) return;
      clearTimeout(timer);
      if (!document.hidden) await redraw();
      if (view === page && active())
        timer = setTimeout(update, dirty || current?.run ? 1800 : 12000);
    }
    async function act(command) {
      if (!current || busy || view !== page) return;
      clearTimeout(timer);
      const res = await request({ thread, scope: current.scope, ...command });
      if (
        res?.accepted &&
        (command.op === "send" || command.op === "steer") &&
        text.value === command.text
      ) {
        drafts.delete(thread);
        text.value = "";
      }
      if (res) await update();
      else if (active()) timer = setTimeout(update, 6000);
    }
    function submit() {
      if (!text.value.trim() || !current) return;
      return act({
        op: current.run ? "steer" : "send",
        text: text.value,
        run: current.run || current.latest,
      });
    }
    async function changes() {
      if (busy || view !== page) return;
      const scope = current.scope;
      const data = await request({ op: "changes", thread, scope });
      if (!data) return;
      clearTimeout(timer);
      page++;
      screen.replaceChildren(
        button("‹ Chat", () => chat(item, allowed)),
        node("h2", "Changes · " + data.total),
      );
      for (const path of data.paths) {
        const diff = node("pre");
        diff.hidden = true;
        const b = button(
          path,
          async () => {
            if (!diff.hidden) {
              diff.hidden = true;
              return;
            }
            const response = await request({ op: "diff", thread, path, scope });
            if (response) {
              diff.textContent = response.diff;
              diff.hidden = false;
            }
          },
          "row",
        );
        screen.append(b, diff);
      }
      if (data.total > data.paths.length)
        screen.append(node("small", "See remaining files on the desktop."));
    }
    await update();
  }
  await index(true);
}
