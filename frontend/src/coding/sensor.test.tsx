import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { request } from "@/lib/transport";
import type { Connections } from "@/lib/types";
import { useSettings } from "@/store/settings";
import { makeModel } from "@/test/fixtures";
import { SensorSettings } from "@/views/sensor-settings";
import { SensorDock, SensorStatus } from "./sensor";
import { useSensorSettings, type SensorFinding } from "./sensor-api";

vi.mock("@/lib/transport", () => ({ request: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const finding = (id: string, changes: Partial<SensorFinding>): SensorFinding => ({
  id,
  thread_id: "chat",
  run_id: "run",
  category: "bug",
  severity: "medium",
  title: "greet() drops the first letter",
  summary: "The agent sliced the name.",
  evidence: {
    source: "diff",
    path: "app.py",
    line: 2,
    quote: ['return f"Hello, {name[1:]}!"'],
    diff: '--- a/app.py\n+++ b/app.py\n@@ -2 +2 @@\n-    return f"Hello, {name}!"\n+    return f"Hello, {name[1:]}!"',
  },
  model: "gemini::gemini-2.5-pro",
  status: "open",
  created_at: "2026-11-28T00:00:00Z",
  updated_at: "2026-11-28T00:00:00Z",
  ...changes,
});

let findings: SensorFinding[];
beforeEach(() => {
  findings = [
    finding("bug", {}),
    finding("test", {
      category: "weakened_check",
      severity: "high",
      title: "The test only checks the first word",
    }),
  ];
  vi.mocked(request).mockImplementation(async (path, init) => {
    if (path === "/api/sensor/settings") return { enabled: true };
    const action = /sensor\/(\w+)\/(ignore|fix)$/.exec(path);
    if (action && init?.method === "POST") {
      const status = action[2] === "fix" ? "fix_requested" : "ignored";
      findings = findings.map((item) => (item.id === action[1] ? { ...item, status } : item));
      return findings.find((item) => item.id === action[1]);
    }
    return { findings, reviewing: false, error: null };
  });
  Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
});

it("warns above the composer, and each finding can be ignored, shared or sent to the agent to fix", async () => {
  findings[0].evidence.supports = [
    {
      source: "message",
      path: null,
      line: null,
      quote: ["The greeting still includes the full name."],
      excerpt: "The greeting still includes the full name.",
    },
  ];
  render(
    <section>
      <SensorDock threadId="chat" />
    </section>,
  );
  // A weakened test is more than a mistake: the warning says so in red.
  const warning = await screen.findByRole("status");
  expect(warning).toHaveTextContent("Open Bot Police found 2 potential issues in this agent's work");
  expect(warning).toHaveClass("high");
  // Under the composer, a small status says Open Bot Police is on and what it found.
  const status = render(<SensorStatus threadId="chat" working />);
  expect(screen.getByRole("status", { name: "Open Bot Police: 2 issues" })).toHaveClass("high");
  status.unmount();

  fireEvent.click(screen.getByRole("button", { name: "Review Open Bot Police findings" }));
  const pane = screen.getByRole("complementary", { name: "Open Bot Police findings" });
  expect(pane).toHaveTextContent("reviewed by gemini-2.5-pro");
  const bug = within(pane).getByRole("article", { name: "greet() drops the first letter" });
  expect(bug).toHaveTextContent("app.py:2");
  expect(bug).toHaveTextContent("The agent's message");
  expect(bug).toHaveTextContent("The greeting still includes the full name.");

  fireEvent.click(within(bug).getByRole("button", { name: "Share" }));
  await waitFor(() =>
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      expect.stringMatching(
        /\*\*Open Bot Police: greet\(\) drops the first letter\*\* in `app\.py:2`[\s\S]*```diff/,
      ),
    ),
  );
  expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
    expect.stringContaining("The greeting still includes the full name."),
  );

  fireEvent.click(within(bug).getByRole("button", { name: "Ask agent to fix" }));
  await waitFor(() => expect(bug).toHaveTextContent("Fix requested"));
  expect(request).toHaveBeenCalledWith(
    "/api/coding/threads/chat/sensor/bug/fix",
    expect.objectContaining({ method: "POST" }),
  );

  const test = within(pane).getByRole("article", { name: "The test only checks the first word" });
  fireEvent.click(within(test).getByRole("button", { name: "Ignore" }));
  await waitFor(() => expect(test).toHaveTextContent("Ignored"));
  // Nothing is left open: the warning goes, and closing the findings leaves nothing behind.
  await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.queryByRole("complementary", { name: "Open Bot Police findings" })).toBeNull();
});

it("says so when Open Bot Police couldn't review, rather than looking like a clean review", async () => {
  const error =
    "Open Bot Police couldn't review this chat's work. Check its model in Settings › Open Bot Police. (401)";
  vi.mocked(request).mockImplementation(async (path) =>
    path === "/api/sensor/settings" ? { enabled: true } : { findings: [], reviewing: false, error },
  );
  const { unmount } = render(<SensorDock threadId="chat" />);
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Check its model in Settings › Open Bot Police",
  );
  expect(screen.queryByRole("button", { name: "Review Open Bot Police findings" })).toBeNull();
  unmount();

  // Nor like a review that found nothing new, when earlier findings are still open.
  vi.mocked(request).mockImplementation(async (path) =>
    path === "/api/sensor/settings"
      ? { enabled: true }
      : { findings: [finding("bug", {})], reviewing: false, error },
  );
  render(<SensorDock threadId="chat" />);
  await screen.findByRole("button", { name: "Review Open Bot Police findings" });
  expect(screen.getAllByRole("status").map((bar) => bar.textContent)).toEqual([
    expect.stringContaining("Check its model in Settings › Open Bot Police"),
    expect.stringContaining("Open Bot Police found a potential issue"),
  ]);
  render(<SensorStatus threadId="chat" working />);
  expect(screen.getByRole("status", { name: "Open Bot Police couldn't review" })).toBeVisible();
});

it("turns on at any time, starting on the default model, and keeps its other settings off while off", async () => {
  const chats = makeModel({ provider: "codex", model: "gpt-a" });
  const connections = {
    model: chats,
    enabled_models: ["codex::gpt-a"],
    secrets: {},
    codex: { connected: true, account_id: "", email: "", expires_at: 0, signing_in: false, error: "" },
    codex_models: [{ id: "gpt-a", name: "GPT A", description: "" }],
    coding_models: [],
    ollama: null,
    require_zdr: false,
  } as unknown as Connections;
  vi.spyOn(api, "getConnections").mockResolvedValue(connections);
  useSettings.setState({ connections });
  useSensorSettings.setState({ settings: null });
  let saved = {
    enabled: false,
    model: null,
    categories: ["misalignment", "weakened_check", "unsupported_claim", "out_of_scope", "security"],
    extra: "",
    reasoning: true,
    timing: "working",
    min_severity: "medium",
    steer: false,
  };
  vi.mocked(request).mockImplementation(async (_path, init) => {
    if (init?.method === "PUT") saved = JSON.parse(String(init.body));
    return saved;
  });
  render(<SensorSettings />);
  const sensor = await screen.findByRole("switch", { name: "Review the agent's work" });
  // Off, with no model chosen yet: the switch works, and what it would use waits for it.
  expect(sensor).toBeEnabled();
  expect(screen.getByText("Experimental")).toBeVisible();
  for (const name of [
    "Misalignment",
    "While the agent works",
    "Read the agent's reasoning",
    "Bugs",
    "Ask the agent to fix",
  ])
    expect(screen.getByRole("switch", { name })).toBeDisabled();
  expect(screen.getByRole("textbox", { name: "Also look for" })).toBeDisabled();
  expect(screen.getByRole("combobox", { name: "Minimum severity" })).toBeDisabled();
  fireEvent.click(sensor);
  await waitFor(() => expect(saved).toMatchObject({ enabled: true, model: chats }));
  await waitFor(() => expect(screen.getByRole("switch", { name: "Misalignment" })).toBeEnabled());
  expect(screen.getByRole("switch", { name: "Misalignment" })).toBeChecked();
  expect(screen.getByRole("switch", { name: "Bugs" })).not.toBeChecked();
  expect(screen.getByRole("switch", { name: "Ask the agent to fix" })).not.toBeChecked();
  const minSeverity = screen.getByRole("combobox", { name: "Minimum severity" });
  expect(minSeverity).toHaveValue("medium");
  fireEvent.change(minSeverity, { target: { value: "high" } });
  await waitFor(() => expect(saved).toMatchObject({ min_severity: "high" }));
});
