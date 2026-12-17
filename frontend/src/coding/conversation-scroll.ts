import { useLayoutEffect, useRef, useState } from "react";

/** Follow new lines without moving the reader through history or delaying the initial layout. */
export function useConversationScroll(hasMessages: boolean, sentAt?: string) {
  const scroll = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const [atBottom, setAtBottom] = useState(true);
  const pause = () => {
    following.current = false;
    setAtBottom(false);
  };

  useLayoutEffect(() => {
    const dock = composer.current;
    const viewport = scroll.current;
    if (!dock || !viewport) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const bottom = () => Math.max(0, viewport.scrollHeight - viewport.clientHeight);
    let frame: number | undefined;
    let target = 0;
    let position = 0;
    let last = 0;
    let gesture = -Infinity;
    let height = -1;

    function cancel() {
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
    }
    // Keep a fractional position across frames. WebKit can round scrollTop to a physical pixel.
    const advance = (now: number) => {
      frame = undefined;
      if (!following.current) return;
      const elapsed = Math.max(0, now - last);
      last = now;
      position += (target - position) * (1 - Math.exp(-elapsed / 52));
      if (reduced.matches || target - position < 1) {
        viewport.scrollTop = target;
        return;
      }
      viewport.scrollTop = position;
      frame = requestAnimationFrame(advance);
    };
    const measure = () => {
      const resized = dock.offsetHeight !== height;
      if (resized) {
        height = dock.offsetHeight;
        dock.parentElement?.style.setProperty("--composer-height", `${height}px`);
      }
      if (!following.current) return;
      target = bottom();
      const distance = target - viewport.scrollTop;
      // Saved Markdown, previews and the composer can settle over several layouts on open.
      // Only ease the small steps that accompany a live reply.
      if (
        resized ||
        reduced.matches ||
        distance <= 1 ||
        distance > 120 ||
        !viewport.querySelector("[data-live-reply]")
      ) {
        cancel();
        viewport.scrollTo({ top: target, behavior: "instant" });
      } else if (frame === undefined) {
        position = viewport.scrollTop;
        last = performance.now();
        frame = requestAnimationFrame(advance);
      }
    };
    const reading = () => {
      gesture = performance.now();
    };
    const keys = (event: KeyboardEvent) => {
      if (
        ["PageUp", "PageDown", "Home", "End", "ArrowUp", "ArrowDown", " "].includes(event.key) &&
        !(event.target instanceof HTMLElement && event.target.closest("input, textarea, [contenteditable]"))
      )
        reading();
    };
    const moved = () => {
      const manual = performance.now() - gesture < 250;
      // A click or a horizontal gesture alone shouldn't interrupt a moving line.
      if (frame !== undefined && (!manual || Math.abs(viewport.scrollTop - position) < 1)) return;
      const distance = bottom() - viewport.scrollTop;
      // Only reader gestures stop following. Layout can also clamp the scroll position in WebKit.
      if (manual || distance <= 2) {
        cancel();
        following.current = distance <= 2;
        setAtBottom(following.current);
      } else if (following.current) {
        measure();
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(dock);
    observer.observe(viewport);
    if (content.current) observer.observe(content.current);
    viewport.addEventListener("scroll", moved);
    viewport.addEventListener("wheel", reading, { passive: true });
    viewport.addEventListener("touchmove", reading, { passive: true });
    viewport.addEventListener("pointerdown", reading);
    window.addEventListener("keydown", keys);
    return () => {
      cancel();
      observer.disconnect();
      viewport.removeEventListener("scroll", moved);
      viewport.removeEventListener("wheel", reading);
      viewport.removeEventListener("touchmove", reading);
      viewport.removeEventListener("pointerdown", reading);
      window.removeEventListener("keydown", keys);
    };
  }, [hasMessages]);

  useLayoutEffect(() => {
    const viewport = scroll.current;
    if (!sentAt || !viewport) return;
    following.current = true;
    viewport.scrollTo({
      top: Math.max(0, viewport.scrollHeight - viewport.clientHeight),
      behavior: "instant",
    });
  }, [sentAt]);
  return { scroll, composer, content, atBottom, pause };
}
