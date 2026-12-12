import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { Chat } from "./chat";

test("a remote chat follows live task steps and retains its draft across a reconnection", async () => {
  const response = {
    run: "r1",
    remote: true,
    status: "running",
    messages: [],
    questions: [],
    findings: [],
    mode: "auto",
  };
  const request = vi
    .fn()
    .mockResolvedValueOnce({ ...response, activity: [{ event_type: "model_call_started", payload: {} }] })
    .mockResolvedValueOnce({ ...response, activity: [] })
    .mockResolvedValueOnce({ ...response, activity: [{ event_type: "summarization_started", payload: {} }] })
    .mockResolvedValueOnce({
      ...response,
      run: null,
      status: "idle",
      messages: [{ role: "compaction", text: "done" }],
    });
  const props = {
    thread: { id: "t1", title: "Build the app", archived: false },
    control: true,
    request,
    back: vi.fn(),
    drafts: new Map(),
  };
  const { rerender } = render(<Chat {...props} revision={0} />);
  expect(await screen.findByText("Thinking")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Message Wavefunction" }));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Keep this draft" } });
  fireEvent.click(screen.getByRole("button", { name: "Close message input" }));
  expect(screen.queryByRole("textbox")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Message Wavefunction" }));
  rerender(<Chat {...props} revision={1} />);
  expect(await screen.findByText("Working")).toBeVisible();
  rerender(<Chat {...props} revision={2} />);
  expect(await screen.findByText("Compacting the conversation…")).toBeVisible();
  rerender(<Chat {...props} revision={3} />);
  expect(await screen.findByText("Context compacted")).toBeVisible();
  expect(screen.getByRole("textbox")).toHaveValue("Keep this draft");
  expect(request.mock.calls.map(([message]) => message.op)).toEqual(["chat", "chat", "chat", "chat"]);
});
