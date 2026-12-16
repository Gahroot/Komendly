import { describe, expect, it } from "vitest";
import {
  TEAM_LIMIT_BELOW_SPEND_REASON, TEAM_OWNER_PAUSED_REASON, TEAM_RESUMING_REASON, currencySymbol,
} from "../contracts";
import { canOwnerResume, planOwnerChange, statusLine, teamControlMode } from "../rules";

const cur = {
  status: "active",
  state: "live",
  stateReason: null as string | null,
  monthlyLimitMinor: 600_00,
  currency: "USD",
  zips: ["94110", "94114"],
  leadEmail: "joe@example.com",
  privacyUrl: null as string | null,
};

describe("team rules: statusLine, control mode, and external pause/resume", () => {
  it("surfaces external/engine pause reasons instead of masking them as 'Turning your ads back on'", () => {
    expect(statusLine({ status: "active", state: "paused", stateReason: TEAM_OWNER_PAUSED_REASON, launchedAt: null }, true)).toBe(TEAM_OWNER_PAUSED_REASON);
    expect(statusLine({ status: "active", state: "paused", stateReason: TEAM_LIMIT_BELOW_SPEND_REASON, launchedAt: null }, true)).toBe(TEAM_LIMIT_BELOW_SPEND_REASON);
    const killMsg = "Komendly paused all team campaigns for a safety check. Nothing is spending.";
    expect(statusLine({ status: "active", state: "paused", stateReason: killMsg, launchedAt: null }, true)).toBe(killMsg);
    expect(statusLine({ status: "active", state: "paused", stateReason: TEAM_RESUMING_REASON, launchedAt: null }, true)).toBe(TEAM_RESUMING_REASON);
  });

  it("maps mandate states to the exact owner UI controls cleanly", () => {
    expect(teamControlMode({ status: "active", state: "live", stateReason: null })).toBe("running");
    expect(teamControlMode({ status: "active", state: "paused", stateReason: TEAM_RESUMING_REASON })).toBe("resuming");
    expect(teamControlMode({ status: "active", state: "paused", stateReason: TEAM_OWNER_PAUSED_REASON })).toBe("paused_resumable");
    expect(teamControlMode({ status: "active", state: "paused", stateReason: TEAM_LIMIT_BELOW_SPEND_REASON })).toBe("paused_resumable");
    expect(teamControlMode({ status: "active", state: "paused", stateReason: "Komendly paused all team campaigns for a safety check." })).toBe("paused_hold");
    expect(teamControlMode({ status: "paused", state: "paused", stateReason: "You paused your ads." })).toBe("paused_resumable");
    expect(teamControlMode({ status: "stopped", state: "stopped", stateReason: "You stopped the team." })).toBe("stopped");
  });

  it("allows resuming an externally paused campaign with owner authorization, and preserves pause on metadata-only edits", () => {
    const extPaused = { ...cur, status: "active", state: "paused", stateReason: TEAM_OWNER_PAUSED_REASON };
    expect(canOwnerResume(extPaused)).toBe(true);

    const zipEdit = planOwnerChange(extPaused, { action: "update", agreed: true, zips: "94110, 94114, 94131" }, { monthToDateMinor: 0 });
    expect(zipEdit).toMatchObject({ ok: true, update: { zips: ["94110", "94114", "94131"] } });
    if (zipEdit.ok && !zipEdit.noop) {
      expect(zipEdit.update.status).toBeUndefined();
      expect(zipEdit.update.stateReason).toBeUndefined();
      expect(zipEdit.actions.some((a) => a.kind === "owner_resumed")).toBe(false);
    }

    const res = planOwnerChange(extPaused, { action: "resume", agreed: true }, { monthToDateMinor: 0 });
    expect(res).toMatchObject({ ok: true, update: { status: "active", stateReason: TEAM_RESUMING_REASON } });
    if (res.ok && !res.noop) {
      expect(res.actions.map((a) => a.kind)).toContain("owner_resumed");
    }

    expect(planOwnerChange(cur, { action: "resume", agreed: true }, { monthToDateMinor: 0 })).toMatchObject({ ok: false, code: "already_active" });
  });

  it("blocks resuming when month spend is already at the limit and resumes smoothly if limit is raised", () => {
    const belowSpend = { ...cur, status: "active", state: "paused", stateReason: TEAM_LIMIT_BELOW_SPEND_REASON, monthlyLimitMinor: 300_00 };
    expect(planOwnerChange(belowSpend, { action: "resume", agreed: true }, { monthToDateMinor: 350_00 })).toMatchObject({ ok: false, status: 409, code: "limit_reached" });
    const raised = planOwnerChange(belowSpend, { action: "resume", agreed: true, monthlyLimit: 500 }, { monthToDateMinor: 350_00 });
    expect(raised).toMatchObject({ ok: true, update: { status: "active", stateReason: TEAM_RESUMING_REASON, monthlyLimitMinor: 500_00 }, pauseReason: null });
    const updatedOnly = planOwnerChange(belowSpend, { action: "update", agreed: true, monthlyLimit: 500 }, { monthToDateMinor: 350_00 });
    expect(updatedOnly).toMatchObject({ ok: true, update: { monthlyLimitMinor: 500_00, stateReason: TEAM_RESUMING_REASON }, pauseReason: null });
  });

  it("formats non-USD currency symbols cleanly", () => {
    expect(currencySymbol("USD")).toBe("$");
    expect(currencySymbol("GBP")).toBe("£");
    expect(currencySymbol("EUR")).toBe("€");
    expect(currencySymbol("")).toBe("$");
  });
});
