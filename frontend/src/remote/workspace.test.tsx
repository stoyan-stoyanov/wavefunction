import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { Workspace } from "./workspace";

test("helper cleanup moves the whole branch to history, then restores it for follow-up work", async () => {
  const main = { id: "a", title: "Plan" };
  const helper = { id: "b", title: "Review", parent_thread_id: "a", helper: true };
  const child = { id: "c", title: "Research", parent_thread_id: "b", helper: true };
  const listing = (archived: boolean) => ({
    projects: [{ id: "p", name: "Project" }],
    chats: [main, { ...helper, archived }, { ...child, status: "running" }].map((item) => ({
      project_id: "p",
      ...item,
    })),
  });
  const rpc = vi.fn().mockResolvedValueOnce(listing(true)).mockResolvedValue(listing(false));
  const props = { rpc, once: true, paused: false, exit: vi.fn() };
  const { rerender } = render(<Workspace {...props} revision={0} />);
  expect(await screen.findByRole("button", { name: "Plan" })).toBeVisible();
  const nested = () => screen.queryByRole("button", { name: "Research" });
  expect(nested()).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Research" } });
  expect(nested()).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Project menu for Project" }));
  fireEvent.click(screen.getByRole("button", { name: "Show archived" }));
  expect(nested()).toBeVisible();
  expect(screen.getByRole("button", { name: "Review" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  rerender(<Workspace {...props} revision={1} />);
  expect(await screen.findByLabelText("Chat running")).toBeVisible();
  expect(nested()).toBeVisible();
});
