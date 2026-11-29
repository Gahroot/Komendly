import { describe, expect, it } from "vitest";
import { GROWTH_SYSTEMS, systemFlagKey, systemHeartbeatId } from "@/lib/growth/systems";
import { GO_LIVE_BARS, stoppedOrDryLines, systemModes, type KlyStops, type ModeRow } from "@/lib/ops/system-modes";

const now = new Date("2026-11-18T12:00:00Z");
const beat = (p: Record<string, unknown> = {}) => ({ firstRunAt: "2026-11-18T11:00:00Z", lastRunAt: "2026-11-18T11:55:00Z", lastOkAt: "2026-11-18T11:55:00Z", lastOutputAt: "2026-11-18T11:55:00Z", runs: 3, outputs: 1, ...p });

describe("systemModes", () => {
  it("OFF without the flag, DRY when the beat says dry, else LIVE; adds other dry heartbeats", () => {
    const [a, b, c] = GROWTH_SYSTEMS;
    const rows = systemModes({
      flags: { [systemFlagKey(b.key)]: true, [systemFlagKey(c.key)]: true },
      beats: { [systemHeartbeatId(a.key)]: beat({ dry: true, wouldAct: 9 }), [systemHeartbeatId(b.key)]: beat({ dry: true, wouldAct: 4 }), [systemHeartbeatId(c.key)]: beat(), "kly:hot": { dry: true, label: "Kly hot follow-up", wouldAct: 2 }, "kly:alerts": { cursor: 1 } },
      now,
    });
    expect(rows).toHaveLength(GROWTH_SYSTEMS.length + 1);
    expect(rows[0]).toMatchObject({ key: a.key, mode: "OFF", health: "off", wouldAct: 0, goLive: null });
    expect(rows[1]).toMatchObject({ key: b.key, mode: "DRY", health: "dry", wouldAct: 4 });
    expect(rows[1].goLive).toBe(GO_LIVE_BARS[b.key] ?? "Go live once you have reviewed its dry output and agree with it.");
    expect(rows[2]).toMatchObject({ key: c.key, mode: "LIVE", health: "healthy", goLive: null });
    expect(rows.at(-1)).toMatchObject({ key: "kly:hot", label: "Kly hot follow-up", mode: "DRY", health: "unregistered", wouldAct: 2 });
  });
});

describe("stoppedOrDryLines", () => {
  const row = (p: Partial<ModeRow>): ModeRow => ({ key: "k", label: "K", mode: "LIVE", health: "healthy", wouldAct: 0, lastRunAt: null, lastError: null, goLive: null, ...p });
  const kly = (p: Partial<KlyStops>): KlyStops => ({ governor: null, governorReported: true, lastGovernorStop: null, dryRun: false, state: "running", pausedDomains: [], ...p });

  it("is empty when everything switched on is live", () => {
    expect(stoppedOrDryLines([row({})], kly({}))).toEqual([]);
  });
  it("lists the governor stop, dry run, paused domains, dry and off systems", () => {
    const lines = stoppedOrDryLines(
      [row({ key: "optimizer", label: "Optimizer", mode: "DRY", wouldAct: 3, goLive: "Unset OPTIMIZER_DRY_RUN." }), row({ key: "winback", mode: "OFF" }), row({ key: "blog", mode: "OFF" })],
      kly({ governor: "bounce rate 6%", dryRun: true, pausedDomains: [{ domain: "a.com", reason: "admin" }] }),
    );
    expect(lines).toEqual([
      "Kly governor STOPPED all cold sending: bounce rate 6%",
      "Kly cold email is in DRY RUN (OUTBOUND_DRY_RUN=1): nothing is sent.",
      "Paused sending domains (1): a.com (admin)",
      "DRY Optimizer: would have acted on 3 last cycle. Unset OPTIMIZER_DRY_RUN.",
      "OFF (2): winback, blog",
    ]);
  });
  it("falls back to the last logged governor stop when Kly does not report it, and shows a non-running state", () => {
    const lines = stoppedOrDryLines([], kly({ governorReported: false, lastGovernorStop: { at: "2026-11-10T08:00:00Z", summary: "complaints" }, state: "waiting for mailboxes" }));
    expect(lines[0]).toBe("Kly governor stop logged 2026-11-10: complaints (Kly does not report whether it is still in force)");
    expect(lines[1]).toBe("Kly: waiting for mailboxes");
  });
});
