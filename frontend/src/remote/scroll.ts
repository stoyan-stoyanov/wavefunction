import { useCallback, useLayoutEffect, useRef, useState } from "react";

export function useChatScroll(showingFiles: boolean) {
  const viewport = useRef<HTMLDivElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const previous = useRef(0);
  const travel = useRef(0);
  const touchY = useRef(0);
  const jumping = useRef(false);
  const [visible, setVisible] = useState(false);
  const [showJump, setShowJump] = useState(false);

  // Only compensate for the measured page above the reader. A simultaneous
  // stream update or dock resize at the bottom must not enter that delta.
  const compensate = useCallback((delta: number) => {
    const el = viewport.current;
    if (!el || !delta) return;
    el.scrollTop = follow.current ? el.scrollHeight : el.scrollTop + delta;
    previous.current = el.scrollTop;
  }, []);

  useLayoutEffect(() => {
    const el = viewport.current;
    const actions = dock.current;
    if (!el || !actions) return;
    function layout() {
      if (!el || !actions) return;
      // Leave room at the end while allowing older messages to pass behind
      // the floating buttons. Resizing the dock isn't a scroll gesture.
      el.style.paddingBottom = actions.offsetHeight + 12 + "px";
      if (follow.current) el.scrollTop = el.scrollHeight;
      previous.current = el.scrollTop;
      travel.current = 0;
      if (el.scrollHeight - el.clientHeight - el.scrollTop < 128) setShowJump(false);
    }
    const observer = new ResizeObserver(layout);
    observer.observe(el);
    observer.observe(actions);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    layout();
    const finish = () => {
      if (jumping.current) {
        jumping.current = false;
        el.scrollTop = el.scrollHeight;
      }
    };
    el.addEventListener("scrollend", finish);
    return () => {
      observer.disconnect();
      el.removeEventListener("scrollend", finish);
    };
  }, [showingFiles]);

  function onScroll() {
    const el = viewport.current;
    if (!el) return;
    const end = el.scrollHeight - el.clientHeight;
    const top = Math.max(0, Math.min(el.scrollTop, end));
    const delta = top - previous.current;
    previous.current = top;
    if (jumping.current) {
      if (end - top > 1) el.scrollTop = end;
      return;
    }
    const gap = end - top;
    follow.current = gap <= 128;
    if (gap < Math.max(180, el.clientHeight * 0.55)) setShowJump(false);
    if (!delta) return;
    travel.current = delta * travel.current < 0 ? delta : travel.current + delta;
    if (gap <= 1 && end > 0) setVisible(false);
    else if (Math.abs(travel.current) >= 32) setVisible(delta < 0);
    if (travel.current <= -32 && gap >= Math.max(760, el.clientHeight * 1.5)) setShowJump(true);
  }
  // A short chat may have no scroll events. A deliberate pull still reveals its toolbar.
  function gesture(distance: number) {
    const el = viewport.current;
    if (el && el.scrollTop <= 0 && Math.abs(distance) >= 24) setVisible(distance < 0);
  }
  return {
    viewport,
    dock,
    visible,
    showJump,
    compensate,
    followEnd() {
      const el = viewport.current;
      follow.current = true;
      travel.current = 0;
      if (el) {
        jumping.current = true;
        el.scrollTop = el.scrollHeight;
        previous.current = el.scrollTop;
      }
      setShowJump(false);
      setVisible(false);
    },
    handlers: {
      onScroll,
      onPointerDown: () => {
        jumping.current = false;
      },
      onWheel: (event: React.WheelEvent) => {
        jumping.current = false;
        gesture(event.deltaY);
      },
      onTouchStart: (event: React.TouchEvent) => {
        jumping.current = false;
        touchY.current = event.touches[0].clientY;
      },
      onTouchMove: (event: React.TouchEvent) => {
        const y = event.touches[0].clientY;
        if (Math.abs(touchY.current - y) < 24) return;
        gesture(touchY.current - y);
        touchY.current = y;
      },
      onKeyDown: (event: React.KeyboardEvent) => {
        jumping.current = false;
        if (["ArrowUp", "PageUp", "Home"].includes(event.key)) setVisible(true);
        if (["ArrowDown", "PageDown", "End"].includes(event.key)) setVisible(false);
      },
    },
  };
}
