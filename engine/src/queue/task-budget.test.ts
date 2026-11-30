import { describe, expect, it } from "vitest";
import { budgetLevel, heartbeatStale, LIVENESS_MS, claimableTypes, CRITICAL_EXIT_MS, isHeavyType, nextCriticalSince, parseTaskBudget, shouldExit } from "./task-budget";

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
