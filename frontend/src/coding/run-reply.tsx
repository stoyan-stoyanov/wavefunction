import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ShownImages } from "./file-links";
import { CodingMarkdown } from "./markdown";
import type { runTranscript } from "./run-transcript";

// Keep Markdown intact. Schedule just the new words, even if another batch arrives
// before their fades finish. A code chip (including its background) is one word.
function useWordFades(text: string, streaming: boolean, live: boolean) {
  const root = useRef<HTMLDivElement>(null);
  const clock = useRef({ count: 0, batch: 0, at: 0, next: 0, step: 35 });
  useLayoutEffect(() => {
    const reply = root.current;
    if (!streaming || !reply?.animate) return;
    const state = clock.current;
    const words = reply.querySelectorAll<HTMLElement>("[data-sd-animate]:not(code > span ~ span)");
    const start = state.count;
    state.count = words.length;
    const added = words.length - start;
    // A reconnect can deliver a whole transcript. Never allocate thousands of animations for it.
    if (!live || added <= 0 || added > 80 || window.matchMedia("(prefers-reduced-motion: reduce)").matches)
      return;
    const now = performance.now();
    // Average the delivery rate across batches. Keep a little text in reserve for
    // brief pauses, but never build up a queue more than half a second behind.
    if (state.batch && now - state.at < 1000) {
      const observed = Math.min(60, (now - state.at) / state.batch);
      state.step = Math.max(12, state.step * 0.8 + observed * 0.2);
    }
    state.at = now;
    state.batch = added;
    const delay = Math.max(0, state.next - now);
    const step = Math.min(state.step, (500 - delay) / added);
    for (let i = start; i < words.length; i++) {
      const word = words[i];
      const offset = delay + (i - start) * step;
      const item = word.closest("li");
      if (item?.querySelector("[data-sd-animate]") === word)
        item.style.setProperty("--marker-delay", `${offset}ms`);
      (word.closest("code") ?? word).animate([{ opacity: 0 }, { opacity: 1 }], {
        delay: offset,
        duration: 155,
        easing: "ease-out",
        fill: "backwards",
      });
    }
    state.next = now + delay + step * added;
  }, [live, streaming, text]);
  return root;
}

/** A reply in a turn. Below its text, it doesn't show again the images the turn's image tools
 * already showed, such as one it links by name. */
export function RunReply({
  turn,
  text,
  streaming,
  restored = false,
}: {
  turn: ReturnType<typeof runTranscript>;
  text: string;
  streaming: boolean;
  restored?: boolean;
}) {
  const [openedAt] = useState(restored ? text.length : 0);
  const live = streaming && text.length > openedAt;
  const reply = useWordFades(text, streaming, live);
  const paths = turn
    .flatMap((item) => (item.kind === "images" ? item.images : []))
    .flatMap((image) => ("path" in image ? [image.path] : []))
    .join("\n");
  // Kept stable while the turn streams, so only a new image updates the reply's previews.
  const shown = useMemo(() => (paths ? paths.split("\n") : []), [paths]);
  return (
    <div className="coding-answer" data-live-reply={live || undefined} ref={reply}>
      <ShownImages.Provider value={shown}>
        <CodingMarkdown streaming={streaming}>{text}</CodingMarkdown>
      </ShownImages.Provider>
    </div>
  );
}
