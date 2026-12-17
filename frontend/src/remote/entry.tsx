import { createRoot } from "react-dom/client";
import { Workspace, type Resume, type Session } from "./workspace";

// Load the decoder only after the user asks to scan in the browser or installed app.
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

export function workspace(
  main: HTMLElement,
  rpc: Session["rpc"],
  once: boolean,
  exit: () => void,
  resume: Resume = { drafts: new Map() },
) {
  const root = createRoot(main);
  let revision = 0;
  let paused = false;
  let mutation = false;
  async function request(message: Record<string, unknown>) {
    if (paused) return;
    mutation = !["chat", "list", "changes", "diff", "file", "notifications"].includes(String(message.op));
    try {
      return await rpc(message);
    } finally {
      mutation = false;
    }
  }
  function selected(id?: string) {
    resume.current = id;
  }
  function render() {
    root.render(
      <Workspace
        rpc={request}
        once={once}
        exit={exit}
        paused={paused}
        revision={revision}
        resume={resume}
        onSelect={selected}
      />,
    );
  }
  function close() {
    paused = true;
    root.unmount();
  }
  render();
  return {
    close,
    suspend: () => {
      resume.interrupted = mutation;
      close();
      return resume;
    },
    pause: () => {
      main.querySelector<HTMLDialogElement>("dialog[open]")?.close();
      paused = true;
      render();
    },
    refresh: () => {
      revision++;
      paused = false;
      render();
    },
  };
}
