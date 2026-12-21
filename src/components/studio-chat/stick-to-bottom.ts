// Stick-to-bottom controller (pure DOM logic, no React): follow new content while the reader is at the bottom; once they
// scroll up, stop following until they come back. Elements attach/detach at any time (callback refs), so a scroll box or
// content box that mounts late, or is replaced, is still observed. Both boxes are observed: the thread growing AND the
// scroll box shrinking (composer grows, a bar loads above) keep the bottom in view. Safari has no scroll anchoring, so
// nothing else does this for us there.

export const STICK_THRESHOLD = 80;

/** The parts of an element the controller touches (HTMLElement satisfies it; tests pass fakes). */
export interface ScrollBox {
  scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
  addEventListener(type: string, fn: (e: Event) => void, opts?: AddEventListenerOptions): void;
  removeEventListener(type: string, fn: (e: Event) => void): void;
  scrollTo?(opts: ScrollToOptions): void;
}
export interface ObserverLike {
  observe(el: object): void;
  disconnect(): void;
}
export interface StickEnv {
  createObserver: (cb: () => void) => ObserverLike;
  /** Coalesce work to the next frame. */
  frame: (cb: () => void) => number;
  cancelFrame: (id: number) => void;
}

const UP_KEYS = new Set(["ArrowUp", "PageUp", "Home"]);

export function createStickToBottom(env: StickEnv, onAtBottom: (atBottom: boolean) => void) {
  let scroll: ScrollBox | null = null;
  let content: object | null = null;
  let observer: ObserverLike | null = null;
  let stuck = true;
  let atBottom = true;
  let lastTop = 0;
  let touchY: number | null = null;
  let raf = 0;

  const gap = (el: ScrollBox) => el.scrollHeight - el.scrollTop - el.clientHeight;
  const scrollable = (el: ScrollBox) => el.scrollHeight > el.clientHeight + 1;
  const report = (v: boolean) => {
    if (v === atBottom) return;
    atBottom = v;
    onAtBottom(v);
  };
  const pin = () => {
    const el = scroll;
    if (!el) return;
    const top = Math.max(0, el.scrollHeight - el.clientHeight);
    if (Math.abs(el.scrollTop - top) > 0.5) el.scrollTop = top;
    lastTop = el.scrollTop;
    report(true);
  };
  /** Size of the box or its content changed: keep the bottom in view while stuck, else just update the pill. */
  const onResize = () => {
    const el = scroll;
    if (!el) return;
    // The reader moved up since our last pin and its scroll event hasn't been handled yet (a fling, scrollbar drag,
    // script): release instead of yanking them back down.
    if (stuck && el.scrollTop < lastTop - 2 && gap(el) >= STICK_THRESHOLD) stuck = false;
    if (stuck) pin();
    else report(gap(el) < STICK_THRESHOLD);
  };
  // The reader's own "up" gestures release the lock at once (before the next resize could pull them back down).
  const release = () => {
    if (scroll && scrollable(scroll)) stuck = false;
  };
  const onWheel = (e: Event) => {
    if ((e as WheelEvent).deltaY < 0) release();
  };
  const onTouchStart = (e: Event) => {
    touchY = (e as TouchEvent).touches?.[0]?.clientY ?? null;
  };
  const onTouchMove = (e: Event) => {
    const y = (e as TouchEvent).touches?.[0]?.clientY;
    if (typeof y === "number" && touchY !== null && y > touchY + 2) release(); // finger down = content scrolls up
    if (typeof y === "number") touchY = y;
  };
  const onKey = (e: Event) => {
    if (UP_KEYS.has((e as KeyboardEvent).key)) release();
  };
  // One read per frame at most: scroll events fire many times a frame (no layout thrash in the handler).
  const onScroll = () => {
    if (raf) return;
    raf = env.frame(() => {
      raf = 0;
      const el = scroll;
      if (!el) return;
      const top = el.scrollTop;
      const near = gap(el) < STICK_THRESHOLD;
      // Scrolling up (scrollbar drag, find-in-page) escapes the lock; reaching the bottom re-engages it.
      if (top < lastTop - 2 && !near) stuck = false;
      if (near) stuck = true;
      lastTop = top;
      report(near);
    });
  };

  const LISTENERS: [string, (e: Event) => void][] = [["scroll", onScroll], ["wheel", onWheel], ["touchstart", onTouchStart], ["touchmove", onTouchMove], ["keydown", onKey]];
  const detachScroll = () => {
    if (!scroll) return;
    for (const [t, fn] of LISTENERS) scroll.removeEventListener(t, fn);
    scroll = null;
  };
  const reobserve = () => {
    observer?.disconnect();
    observer = null;
    if (!scroll && !content) return;
    observer = env.createObserver(onResize);
    if (scroll) observer.observe(scroll);
    if (content) observer.observe(content);
  };

  return {
    /** Callback ref for the scrolling element. */
    setScroll(el: ScrollBox | null) {
      if (el === scroll) return;
      detachScroll();
      scroll = el;
      if (el) {
        for (const [t, fn] of LISTENERS) el.addEventListener(t, fn, t === "keydown" ? undefined : { passive: true });
        lastTop = el.scrollTop;
        if (stuck) pin();
      }
      reobserve();
    },
    /** Callback ref for the content element (its growth is what we follow). */
    setContent(el: object | null) {
      if (el === content) return;
      content = el;
      reobserve();
      if (el && stuck) pin();
    },
    /** Jump (or glide, for the pill) to the newest content and follow it again. */
    scrollToBottom(smooth = false) {
      stuck = true;
      const el = scroll;
      if (smooth && el?.scrollTo) {
        el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
        report(true);
      } else pin();
    },
    /** Re-check after the app changed the thread (a React commit). WebKit's ResizeObserver can miss a growth inside a
     *  scroll box for several frames, so the chat calls this after every commit too; it's a no-op when nothing moved. */
    sync: onResize,
    isStuck: () => stuck,
    destroy() {
      detachScroll();
      observer?.disconnect();
      observer = null;
      content = null;
      if (raf) env.cancelFrame(raf);
      raf = 0;
    },
  };
}
export type StickController = ReturnType<typeof createStickToBottom>;
