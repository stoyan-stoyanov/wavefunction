import { createRoot } from "react-dom/client";
import { Workspace, type Session } from "./workspace";

export { inApp } from "../lib/platform";

// Load the decoder only after the user asks to scan in the installed app.
export async function scan(video: HTMLVideoElement, signal: AbortSignal) {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: "environment" } },
    audio: false,
  });
  function stop() {
    stream.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
  }
  try {
    if (signal.aborted) return;
    signal.addEventListener("abort", stop, { once: true });
    video.srcObject = stream;
    await video.play();
    const { default: decode } = await import("jsqr");
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw Error();
    const scale = Math.min(1, 900 / Math.max(video.videoWidth, video.videoHeight));
    const width = (canvas.width = Math.round(video.videoWidth * scale));
    const height = (canvas.height = Math.round(video.videoHeight * scale));
    while (!signal.aborted) {
      ctx.drawImage(video, 0, 0, width, height);
      const frame = ctx.getImageData(0, 0, width, height);
      const code = decode(frame.data, width, height, { inversionAttempts: "dontInvert" });
      if (code) return code.data;
      await new Promise((resolve) => window.setTimeout(resolve, 180));
    }
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
  }
}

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
