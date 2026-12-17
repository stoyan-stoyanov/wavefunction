import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { Chat } from "./chat";

test("a remote chat follows live task steps and retains its draft across a reconnection", async ({
  onTestFinished,
}) => {
  let approach: (near: boolean) => void = vi.fn();
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(private notify: (entries: { isIntersecting: boolean }[]) => void) {}
      observe() {
        approach = (near) => this.notify([{ isIntersecting: near }]);
      }
      disconnect() {}
    },
  );
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const active = { id: "running:0", role: "user", text: "Running question" };
  const response = {
    run: "r1",
    remote: true,
    status: "running",
    scope: "scope",
    older: "first",
    messages: [active, { id: "first:0", role: "user", text: "Recent question" }],
    questions: [],
    findings: [],
    mode: "auto",
  };
  const previous = {
    scope: "scope",
    older: null,
    messages: [{ id: "older:0", role: "user", text: "Earlier question" }, active],
  };
  const request = vi
    .fn()
    .mockResolvedValueOnce({ ...response, activity: [{ event_type: "model_call_started", payload: {} }] })
    .mockResolvedValueOnce(previous)
    .mockResolvedValueOnce(previous)
    .mockResolvedValueOnce({ ...response, activity: [] })
    .mockResolvedValueOnce({
      ...response,
      older: "next",
      messages: [active, { id: "next:0", role: "user", text: "Queued question" }],
      activity: [{ event_type: "summarization_started", payload: {} }],
    })
    .mockResolvedValueOnce({ ...previous, messages: [...previous.messages, response.messages[1]] })
    .mockResolvedValueOnce({
      ...response,
      older: "next",
      run: null,
      status: "idle",
      messages: [{ role: "compaction", text: "done" }],
    });
  const props = {
    thread: { id: "t1", title: "Build the app", archived: false },
    control: true,
    history: true,
    request,
    back: vi.fn(),
    drafts: new Map(),
  };
  const { rerender } = render(<Chat {...props} revision={0} />);
  expect(await screen.findByText("Thinking")).toBeVisible();
  expect(screen.queryByText("Earlier question")).toBeNull();
  act(() => approach(true));
  expect(await screen.findByText("Earlier question")).toBeVisible();
  expect(request.mock.calls[1][0]).toMatchObject({ thread: "t1", scope: "scope", before: "first" });
  act(() => approach(false));
  expect(screen.queryByText("Earlier question")).toBeNull();
  act(() => approach(true));
  expect(await screen.findByText("Earlier question")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Message Wavefunction" }));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Keep this draft" } });
  fireEvent.click(screen.getByRole("button", { name: "Close message input" }));
  expect(screen.queryByRole("textbox")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Message Wavefunction" }));
  rerender(<Chat {...props} revision={1} />);
  expect(await screen.findByText("Working")).toBeVisible();
  expect(screen.getAllByRole("group", { name: "Your message" }).map((row) => row.textContent)).toEqual([
    "Earlier question",
    "Running question",
    "Recent question",
  ]);
  rerender(<Chat {...props} revision={2} />);
  expect(await screen.findByText("Compacting the conversation…")).toBeVisible();
  // The live page advanced while reading. Fetch just the new gap and trim overlap.
  expect(screen.getByText("Earlier question")).toBeVisible();
  act(() => approach(true));
  expect(await screen.findByText("Recent question")).toBeVisible();
  expect(screen.getAllByRole("group", { name: "Your message" }).map((row) => row.textContent)).toEqual([
    "Earlier question",
    "Recent question",
    "Running question",
    "Queued question",
  ]);
  rerender(<Chat {...props} revision={3} />);
  expect(await screen.findByText("Context compacted")).toBeVisible();
  expect(screen.getByRole("textbox")).toHaveValue("Keep this draft");
  expect(request.mock.calls.map(([message]) => message.before)).toEqual([
    "",
    "first",
    "first",
    "",
    "",
    "next",
    "",
  ]);
});
