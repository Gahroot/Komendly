import { describe, expect, it } from "vitest";
import { createStickToBottom, type ScrollBox } from "../stick-to-bottom";

class FakeBox implements ScrollBox {
  scrollTop = 0;
  scrollHeight: number;
  clientHeight: number;
  listeners = new Map<string, Set<(e: Event) => void>>();
  constructor(scrollHeight: number, clientHeight: number) {
    this.scrollHeight = scrollHeight;
    this.clientHeight = clientHeight;
  }
  addEventListener(t: string, fn: (e: Event) => void) {
    if (!this.listeners.has(t)) this.listeners.set(t, new Set());
    this.listeners.get(t)!.add(fn);
  }
  removeEventListener(t: string, fn: (e: Event) => void) {
    this.listeners.get(t)?.delete(fn);
  }
  fire(t: string, e: object = {}) {
    for (const fn of this.listeners.get(t) ?? []) fn(e as Event);
  }
  count() {
    let n = 0;
    for (const s of this.listeners.values()) n += s.size;
    return n;
  }
}

function setup() {
  const observers: { cb: () => void; targets: object[]; live: boolean }[] = [];
  const frames: (() => void)[] = [];
  const reports: boolean[] = [];
  const c = createStickToBottom(
    {
      createObserver: (cb) => {
        const o = { cb, targets: [] as object[], live: true };
        observers.push(o);
        return { observe: (el) => o.targets.push(el), disconnect: () => { o.live = false; } };
      },
      frame: (cb) => frames.push(cb),
      cancelFrame: () => undefined,
    },
    (v) => reports.push(v),
  );
  const resize = () => observers.filter((o) => o.live).forEach((o) => o.cb());
  const runFrames = () => frames.splice(0).forEach((f) => f());
  return { c, observers, resize, runFrames, reports };
}

describe("stick-to-bottom controller", () => {
  it("attaches when the scroll and content elements mount late (after the first render)", () => {
    const { c, observers, resize } = setup();
    expect(observers).toHaveLength(0); // nothing mounted yet: nothing observed, no crash
    const box = new FakeBox(2000, 600);
    const content = {};
    c.setScroll(box);
    c.setContent(content);
    expect(box.scrollTop).toBe(1400); // pinned on attach
    const live = observers.filter((o) => o.live);
    expect(live).toHaveLength(1);
    expect(live[0]!.targets).toEqual([box, content]); // both boxes observed
    box.scrollHeight = 2600; // a reply grows
    resize();
    expect(box.scrollTop).toBe(2000);
  });

  it("re-attaches to a replaced scroll element and releases the old one", () => {
    const { c, resize } = setup();
    const a = new FakeBox(1000, 500);
    c.setScroll(a);
    c.setContent({});
    expect(a.count()).toBeGreaterThan(0);
    const b = new FakeBox(3000, 500);
    c.setScroll(null);
    c.setScroll(b);
    expect(a.count()).toBe(0);
    expect(b.scrollTop).toBe(2500);
    b.scrollHeight = 3400;
    resize();
    expect(b.scrollTop).toBe(2900);
  });

  it("keeps the bottom when the scroll box itself shrinks (composer grows)", () => {
    const { c, resize } = setup();
    const box = new FakeBox(3000, 600);
    c.setScroll(box);
    c.setContent({});
    box.clientHeight = 500;
    resize();
    expect(box.scrollTop).toBe(2500);
  });

  it("stops following once the reader scrolls up (wheel), shows the pill, and follows again from the pill", () => {
    const { c, resize, runFrames, reports } = setup();
    const box = new FakeBox(3000, 600);
    c.setScroll(box);
    c.setContent({});
    box.fire("wheel", { deltaY: -120 });
    box.scrollTop = 1500;
    box.fire("scroll");
    runFrames();
    expect(c.isStuck()).toBe(false);
    expect(reports.at(-1)).toBe(false);
    box.scrollHeight = 3600; // streaming continues: no yank
    resize();
    expect(box.scrollTop).toBe(1500);
    c.scrollToBottom();
    expect(box.scrollTop).toBe(3000);
    expect(c.isStuck()).toBe(true);
    expect(reports.at(-1)).toBe(true);
  });

  it("a scroll up that a content shrink caused (clamp) does not release the lock", () => {
    const { c, resize, runFrames } = setup();
    const box = new FakeBox(3000, 600);
    c.setScroll(box);
    c.setContent({});
    box.scrollHeight = 2950; // e.g. live checklist collapses into one line
    box.scrollTop = 2350;
    box.fire("scroll");
    runFrames();
    expect(c.isStuck()).toBe(true);
    box.scrollHeight = 3300;
    resize();
    expect(box.scrollTop).toBe(2700);
  });

  it("coalesces many scroll events into one read per frame", () => {
    const { c, runFrames, reports } = setup();
    const box = new FakeBox(3000, 600);
    c.setScroll(box);
    for (let i = 0; i < 20; i++) box.fire("scroll");
    expect(reports).toHaveLength(0);
    runFrames();
    expect(reports.length).toBeLessThanOrEqual(1);
  });

  it("destroy detaches everything", () => {
    const { c, observers } = setup();
    const box = new FakeBox(1000, 500);
    c.setScroll(box);
    c.setContent({});
    c.destroy();
    expect(box.count()).toBe(0);
    expect(observers.every((o) => !o.live)).toBe(true);
  });
});

describe("stick-to-bottom sync (commit-time fallback for WebKit)", () => {
  it("pins on sync when the observer missed a growth, and leaves a scrolled-up reader alone", () => {
    const { c, runFrames } = setup();
    const box = new FakeBox(2000, 600);
    c.setScroll(box);
    c.setContent({});
    box.scrollHeight = 2030; // no observer callback
    c.sync();
    expect(box.scrollTop).toBe(1430);
    box.fire("wheel", { deltaY: -100 });
    box.scrollTop = 500;
    box.fire("scroll");
    runFrames();
    box.scrollHeight = 2400;
    c.sync();
    expect(box.scrollTop).toBe(500);
  });
});

describe("stick-to-bottom release before the scroll frame", () => {
  it("a resize right after the reader scrolled up (scroll frame not run yet) does not yank them back", () => {
    const { c, resize } = setup();
    const box = new FakeBox(3000, 600);
    c.setScroll(box);
    c.setContent({});
    box.scrollTop = 1500; // programmatic/fling scroll, its frame hasn't run
    box.scrollHeight = 3200;
    resize();
    expect(box.scrollTop).toBe(1500);
    expect(c.isStuck()).toBe(false);
  });
});
