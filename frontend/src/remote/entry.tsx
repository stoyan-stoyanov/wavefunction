import { createRoot } from "react-dom/client";
import { Workspace, type Session } from "./workspace";

export function workspace(main: HTMLElement, rpc: Session["rpc"], once: boolean, exit: () => void) {
  const root = createRoot(main);
  let revision = 0;
  function render(paused: boolean) {
    root.render(<Workspace rpc={rpc} once={once} exit={exit} paused={paused} revision={revision} />);
  }
  render(false);
  return {
    close: () => root.unmount(),
    pause: () => render(true),
    refresh: () => {
      revision++;
      render(false);
    },
  };
}
