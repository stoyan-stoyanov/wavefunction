import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { request } from "@/lib/transport";
import { SensorDock } from "./sensor";
import type { SensorFinding } from "./sensor-api";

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
  render(
    <section>
      <SensorDock threadId="chat" />
    </section>,
  );
  // A weakened test is more than a mistake: the warning says so in red.
  const warning = await screen.findByRole("status");
  expect(warning).toHaveTextContent("Sensor found 2 potential issues in this agent's work");
  expect(warning).toHaveClass("high");

  fireEvent.click(screen.getByRole("button", { name: "Review Sensor findings" }));
  const pane = screen.getByRole("complementary", { name: "Sensor findings" });
  expect(pane).toHaveTextContent("reviewed by gemini-2.5-pro");
  const bug = within(pane).getByRole("article", { name: "greet() drops the first letter" });
  expect(bug).toHaveTextContent("app.py:2");

  fireEvent.click(within(bug).getByRole("button", { name: "Share" }));
  await waitFor(() =>
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      expect.stringMatching(/\*\*Sensor: greet\(\) drops the first letter\*\* in `app\.py:2`[\s\S]*```diff/),
    ),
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
  expect(screen.queryByRole("complementary", { name: "Sensor findings" })).toBeNull();
});

it("says so when Sensor couldn't review, rather than looking like a clean review", async () => {
  const error = "Sensor couldn't review this chat's work. Check its model in Settings › Sensor. (401)";
  vi.mocked(request).mockImplementation(async (path) =>
    path === "/api/sensor/settings" ? { enabled: true } : { findings: [], reviewing: false, error },
  );
  const { unmount } = render(<SensorDock threadId="chat" />);
  expect(await screen.findByRole("status")).toHaveTextContent("Check its model in Settings › Sensor");
  expect(screen.queryByRole("button", { name: "Review Sensor findings" })).toBeNull();
  unmount();

  // Nor like a review that found nothing new, when earlier findings are still open.
  vi.mocked(request).mockImplementation(async (path) =>
    path === "/api/sensor/settings"
      ? { enabled: true }
      : { findings: [finding("bug", {})], reviewing: false, error },
  );
  render(<SensorDock threadId="chat" />);
  await screen.findByRole("button", { name: "Review Sensor findings" });
  expect(screen.getAllByRole("status").map((bar) => bar.textContent)).toEqual([
    expect.stringContaining("Check its model in Settings › Sensor"),
    expect.stringContaining("Sensor found a potential issue"),
  ]);
});
