"use client";
// Stick-to-bottom (pattern from production chat UIs, e.g. diffusionstudio/editor stick-to-bottom, NextChat useScrollToBottom):
// follow new content while the reader is at the bottom; once they scroll up, stop following and offer a pill.
// Callback refs: the scroll box and content box are (re)attached whenever they mount or are replaced, and both are
// observed, so a box that resizes (composer grows, a bar loads above the thread) keeps the bottom in view too.
import { useCallback, useRef, useState } from "react";
import { createStickToBottom, type StickController } from "./stick-to-bottom";

export function useStickToBottom() {
  const [atBottom, setAtBottom] = useState(true);
  const ctrl = useRef<StickController | null>(null);
  const get = useCallback(() => {
    if (!ctrl.current) {
      ctrl.current = createStickToBottom(
        {
          createObserver: (cb) => new ResizeObserver(cb),
          frame: (cb) => requestAnimationFrame(cb),
          cancelFrame: (id) => cancelAnimationFrame(id),
        },
        setAtBottom,
      );
    }
    return ctrl.current;
  }, []);
  const scrollRef = useCallback((el: HTMLDivElement | null) => get().setScroll(el), [get]);
  const contentRef = useCallback((el: HTMLDivElement | null) => get().setContent(el), [get]);
  // No unmount cleanup needed: React calls both callback refs with null, which removes the listeners and the observer.
  /** `smooth` (the pill) glides unless the reader prefers reduced motion; sending always jumps so the new turn shows at once. */
  const scrollToBottom = useCallback((smooth = false) => {
    get().scrollToBottom(smooth && !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }, [get]);
  const sync = useCallback(() => ctrl.current?.sync(), []);
  return { scrollRef, contentRef, atBottom, scrollToBottom, sync };
}
