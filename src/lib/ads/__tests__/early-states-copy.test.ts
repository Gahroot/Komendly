// Deliberate copy changes on the early screens: the dead "confirm your email to download" lines are gone, the Meta guide has
// no time claim, and the owner never meets developer words.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as gate from "../download-gate";
import { adTextFile, LAUNCH_GUIDE_TITLE } from "../launch-guide";
import { GOAL_LABELS, GOAL_PLAIN, TRIAL_REASON_MESSAGES } from "../run-labels";
import { AD_GOALS } from "../contracts";
import { RUN_ERROR_COPY } from "../run-error";

const read = (f: string) => readFileSync(join(process.cwd(), f), "utf8");

describe("no 'confirm your email to download' anywhere an owner can see it", () => {
  it("the gate module no longer carries the message, and no email_unverified reason line exists", () => {
    expect(Object.keys(gate)).toEqual(["downloadNeedsVerifiedEmail"]);
    expect(TRIAL_REASON_MESSAGES.email_unverified).toBeUndefined();
    for (const f of ["src/lib/ads/download-gate.ts", "src/lib/ads/run-labels.ts", "src/lib/ads/download-gate-server.ts", "src/components/ads/download-gate.tsx", "src/lib/zapier/server.ts", "src/lib/agent-keys/mcp-server.ts", "src/lib/agent-keys/ad-gallery.ts"]) {
      expect(read(f), f).not.toMatch(/Confirm your email to download|Verify your email to download|DOWNLOAD_GATE_MESSAGE/);
    }
  });
  it("the download gate component draws no dialog and asks for no email", () => {
    const code = read("src/components/ads/download-gate.tsx");
    expect(code).not.toMatch(/Dialog|VerifyEmailNotice|Confirm your email/);
  });
});

describe("the Meta guide title is a plain heading, not a time promise", () => {
  it("is 'How to post your ads on Meta' (no minutes) and the ad-text.txt uses it", () => {
    expect(LAUNCH_GUIDE_TITLE).toBe("How to post your ads on Meta");
    expect(LAUNCH_GUIDE_TITLE).not.toMatch(/minutes?|\d/);
    expect(adTextFile("Joe's Bakery", [])).toContain("HOW TO POST YOUR ADS ON META (Facebook + Instagram)");
  });
});

describe("plain words on the early screens", () => {
  it("every goal has an owner-words label; 'Let Ozzy choose' replaces the agent wording", () => {
    for (const g of AD_GOALS) expect(GOAL_PLAIN[g]).toBeTruthy();
    expect(GOAL_PLAIN.auto).toBe("Let Ozzy choose");
    expect(GOAL_LABELS.auto).toBe("Let Ozzy choose");
    expect(Object.values(GOAL_PLAIN).join(" ")).not.toMatch(/agent|awareness|traffic|leads/i);
  });
  it("the failure reasons talk about 'your ads', not a 'run'", () => {
    expect(RUN_ERROR_COPY.stopped).toBe("Your ads stopped before they finished. We refunded any credits we held for them.");
    for (const text of Object.values(RUN_ERROR_COPY)) expect(text).not.toMatch(/\brun\b|extraction|agent/i);
  });
  it("the sign-up-blocked card does not say 'awareness levels'", () => {
    expect(read("src/components/ads/start-run-upsell.tsx")).not.toMatch(/awareness/i);
  });
});
