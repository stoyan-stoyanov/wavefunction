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
    }
  }
  const index = async () => {
    if (busy) return;
    page++;
    const data = await request({ op: "list" });
    if (!data) return;
    screen.replaceChildren(
      node("h1", "Chats"),
      node("small", data.control ? "Control · File tools only" : "View only"),
    );
    if (!data.chats.length)
      screen.append(
        node(
          "p",
          "No shared chats available. Check your desktop settings.",
          "notice",
        ),
      );
    for (const item of data.chats) {
      const b = button(item.title, () => chat(item, data.control), "row");
      b.prepend(node("small", item.project || "Unassigned"));
      screen.append(b);
    }
    screen.append(button("Refresh", index));
  };
  async function chat(item, control) {
    if (busy) return;
    const view = ++page;
    const thread = item.id;
    const bar = node("div", "", "bar"),
      status = node("small"),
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
    bar.append(
      button("‹ Chats", index),
      button("Refresh", update),
      button("Changes", changes),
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
      status.textContent = [
        data.mode === "plan" ? "Plan" : "Code",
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
      const key = JSON.stringify([data.run, data.sequence]);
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
      const res = await request({ thread, ...command });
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
      const data = await request({ op: "changes", thread });
      if (!data) return;
      clearTimeout(timer);
      page++;
      screen.replaceChildren(
        button("‹ Chat", () => chat(item, control)),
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
            const response = await request({ op: "diff", thread, path });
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
  await index();
}
