import { useRef, useState, type TouchEvent } from "react";

export function usePull(refresh: () => void) {
  const start = useRef<number | null>(null);
  const [ready, setReady] = useState(false);
  function cancel() {
    start.current = null;
    setReady(false);
  }
  return {
    ready,
    handlers: {
      onTouchStart(event: TouchEvent<HTMLDivElement>) {
        cancel();
        if (event.currentTarget.scrollTop <= 0 && event.touches.length === 1)
          start.current = event.touches[0].clientY;
      },
      onTouchMove(event: TouchEvent<HTMLDivElement>) {
        if (start.current === null) return;
        if (event.touches.length !== 1 || event.currentTarget.scrollTop > 0) return cancel();
        setReady(event.touches[0].clientY - start.current > 72);
      },
      onTouchEnd() {
        if (ready && start.current !== null) refresh();
        cancel();
      },
      onTouchCancel: cancel,
    },
  };
}

export function useSwipeBack(back: () => void) {
  const start = useRef<React.Touch | null>(null);
  return {
    onTouchStart(event: TouchEvent) {
      const touch = event.touches[0];
      const target = event.target as Element;
      start.current =
        event.touches.length === 1 &&
        touch.clientX < 64 &&
        !target.closest("input,textarea,select,dialog,pre,table,.remote-changes")
          ? touch
          : null;
    },
    onTouchCancel() {
      start.current = null;
    },
    onTouchEnd(event: TouchEvent) {
      const first = start.current;
      start.current = null;
      if (!first || event.touches.length || window.getSelection()?.toString()) return;
      const last = event.changedTouches[0];
      if (last.clientX - first.clientX > Math.max(76, 2 * Math.abs(last.clientY - first.clientY))) back();
    },
  };
}
