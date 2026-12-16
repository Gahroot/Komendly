import { describe, expect, it } from "vitest";
import { budgetLevel, heartbeatStale, LIVENESS_MS, claimableTypes, CRITICAL_EXIT_MS, isHeavyType, nextCriticalSince, orphanBrowsers, parseTaskBudget, shouldExit, subreaperPids, waitForTaskRoom } from "./task-budget";

describe("task budget", () => {
  it("parses cgroup files; unlimited or missing is no budget", () => {
    expect(parseTaskBudget("984\n", "1000\n")).toEqual({ current: 984, max: 1000 });
    expect(parseTaskBudget("12", "max")).toBeNull();
    expect(parseTaskBudget(null, "1000")).toBeNull();
  });
  it("levels: ok below 70%, tight from 70%, critical from 92%", () => {
    expect(budgetLevel({ current: 230, max: 1000 })).toBe("ok");
    expect(budgetLevel({ current: 700, max: 1000 })).toBe("tight");
    expect(budgetLevel({ current: 984, max: 1000 })).toBe("critical");
    expect(budgetLevel(null)).toBe("ok");
  });
  it("tight budget drops browser/ffmpeg work but keeps QC, planning and cleanup", () => {
    const types = ["extract", "plan", "render_static", "render_motion", "qc", "studio_turn", "studio_capture", "cleanup", "bonus_generate", "publish_meta"];
    expect(claimableTypes(types, "ok")).toEqual(types);
    expect(claimableTypes(types, "tight")).toEqual(["plan", "qc", "cleanup", "bonus_generate", "publish_meta"]);
    expect(isHeavyType("render_motion")).toBe(true);
    expect(isHeavyType("qc")).toBe(false);
  });
  it("exits only after staying critical for the whole window", () => {
    let since = nextCriticalSince(null, "critical", 0);
    expect(shouldExit(since, CRITICAL_EXIT_MS - 1)).toBe(false);
    since = nextCriticalSince(since, "critical", CRITICAL_EXIT_MS - 1);
    expect(shouldExit(since, CRITICAL_EXIT_MS)).toBe(true);
    expect(nextCriticalSince(since, "tight", CRITICAL_EXIT_MS)).toBeNull();
  });
  it("heartbeat is stale only after the liveness window", () => {
    expect(heartbeatStale(0, LIVENESS_MS - 1)).toBe(false);
    expect(heartbeatStale(0, LIVENESS_MS)).toBe(true);
  });
});

describe("waitForTaskRoom", () => {
  it("waits while the box is tight and goes once there is room; gives up after maxMs", async () => {
    let t = 0; const reads = [{ current: 900, max: 1000 }, { current: 800, max: 1000 }, { current: 300, max: 1000 }];
    const r = await waitForTaskRoom({ read: async () => reads.shift() ?? null, sleep: async (ms) => { t += ms; }, now: () => t, pollMs: 5_000 });
    expect(r).toEqual({ waitedMs: 10_000, level: "ok" });
    let u = 0;
    const g = await waitForTaskRoom({ read: async () => ({ current: 990, max: 1000 }), sleep: async (ms) => { u += ms; }, now: () => u, maxMs: 20_000, pollMs: 5_000 });
    expect(g.level).toBe("critical"); expect(g.waitedMs).toBe(20_000);
  });
});

describe("orphanBrowsers", () => {
  it("picks headless browser mains reparented to init for 2+ min; never our own, their renderers or other orphans", () => {
    const rows = [
      { pid: 10, ppid: 1, ageSec: 600, cmd: "/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell --headless --remote-debugging-pipe" },
      { pid: 11, ppid: 10, ageSec: 600, cmd: "/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell --type=renderer" },
      { pid: 12, ppid: 7, ageSec: 600, cmd: "/opt/headless-shell --allow-pre-commit-input" },
      { pid: 13, ppid: 1, ageSec: 30, cmd: "/opt/headless-shell --allow-pre-commit-input" },
      { pid: 14, ppid: 1, ageSec: 900, cmd: "ffmpeg -i in.mp4 out.mp4" },
      { pid: 15, ppid: 1, ageSec: 900, cmd: "/opt/headless-shell --type=gpu-process" },
    ];
    expect(orphanBrowsers(rows)).toEqual([10]);
    // reparented, but its run (process group leader 20) is still alive: in use
    expect(orphanBrowsers([...rows, { pid: 20, ppid: 7, ageSec: 900, cmd: "node run-studio-agent.mjs" }, { pid: 21, ppid: 1, pgid: 20, ageSec: 900, cmd: "/opt/headless-shell" }])).toEqual([10]);
    expect(orphanBrowsers([{ pid: 21, ppid: 1, pgid: 20, ageSec: 900, cmd: "/opt/headless-shell" }])).toEqual([21]);
  });
  it("recognizes orphans reparented to tini running as subreaper (pid 2 on Railway), without matching non-tini parent shells", () => {
    const tiniRows = [
      { pid: 2, ppid: 1, ageSec: 3600, cmd: "/usr/bin/tini -s -g -- node --import tsx src/main.ts" },
      { pid: 3, ppid: 2, ageSec: 3600, cmd: "node --import tsx src/main.ts" },
      { pid: 40, ppid: 2, ageSec: 600, cmd: "/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell --headless" },
      { pid: 41, ppid: 3, ageSec: 600, cmd: "/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell --headless" },
    ];
    const reapers = subreaperPids(tiniRows, 3); // pid 3 is node, not tini
    expect(reapers).toEqual([1]);
    expect(subreaperPids(tiniRows, 2)).toEqual([1, 2]);
    expect(orphanBrowsers(tiniRows, 120, subreaperPids(tiniRows, 2))).toEqual([40]);
    expect(subreaperPids([{ pid: 99, ppid: 1, ageSec: 3600, cmd: "/bin/bash" }], 99)).toEqual([1]);
  });
});

describe("summarizeTasks", () => {
  it("groups threads by program, Chrome by process type, node by script", async () => {
    const { summarizeTasks } = await import("./task-budget");
    const out = summarizeTasks([
      { cmd: "/opt/chrome/chrome --type=renderer --x", threads: 20 },
      { cmd: "/opt/chrome/chrome --type=renderer --y", threads: 22 },
      { cmd: "/opt/chrome/chrome --headless", threads: 40 },
      { cmd: "node /app/node_modules/hyperframes/dist/cli.js render", threads: 11 },
      { cmd: "ffmpeg -i x", threads: 9 },
    ]);
    expect(out[0]).toEqual({ prog: "chrome:renderer", procs: 2, threads: 42 });
    expect(out.map((o) => o.prog)).toEqual(["chrome:renderer", "chrome:browser", "node dist/cli.js", "ffmpeg"]);
  });
});
