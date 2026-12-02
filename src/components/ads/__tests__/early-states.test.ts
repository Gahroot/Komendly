// What the owner sees before the ads exist: the "what we found" screen, the reading/writing/drawing progress, and the
// pack page's return-from-Stripe notes. Static markup (effects do not run), like the other render tests.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Extraction } from "@/lib/ads/contracts";
import type { RunView } from "@/lib/ads/run-types";

vi.mock("@/components/ozzy/store", () => ({ ozzy: { emit: () => undefined } }));
vi.mock("@/lib/analytics/track", () => ({ track: () => undefined }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, replace: () => undefined }) }));

import { ConfirmChanges } from "../confirm-changes";
import { ConfirmCountdown } from "../confirm-countdown";
import { ExtractionReview } from "../extraction-review";
import { PackReturnBanner } from "../pack-return-banner";
import { RunCompanion } from "../run-companion";
import { RunProgress } from "../run-progress";
import { RunRetryForm } from "../run-retry-form";
import { RetryExtractionDialog } from "../retry-extraction-dialog";
import { CANCELED_LINE, parsePackReturn, packReturnBanner } from "@/lib/ads/pack-return";
import { LEAVE_LINE, PROGRESS_STEPS, currentProgressStep, readyLine } from "@/lib/ads/run-progress-copy";

const src = (f: string) => readFileSync(join(__dirname, "..", f), "utf8");
// Words an owner should never meet on these screens.
const BANNED = /extraction|\bagents?\b|retry|awareness|problem aware|solution aware|top pains?|landing page|\bpains?\b|unlimited|\| Komendly/i;

const extraction: Extraction = {
  url: "https://joesplumbing.com", domain: "joesplumbing.com", brandName: "Joe's Plumbing",
  audience: "Homeowners in Austin with a leaking pipe.", mainOffer: "Same-day plumbing repairs.",
  pains: [
    { text: "Waiting all day for a plumber", sourceUrl: "https://joesplumbing.com/reviews", quote: "He showed up in an hour" },
    { text: "Surprise bills", sourceUrl: "https://joesplumbing.com" },
    { text: "Messy work", sourceUrl: "https://joesplumbing.com" },
    { text: "No answer on weekends", sourceUrl: "https://joesplumbing.com" },
  ],
  proof: [], facts: [], landingPage: "https://www.joesplumbing.com/services", suggestedGoal: "leads", voice: undefined,
  colors: [{ hex: "#1A73E8", role: "primary" }, { hex: "#FFC107", role: "accent" }], fonts: [{ family: "Inter", role: "body" }], logoKey: null, assets: [],
};
const NOW = "2026-12-01T10:00:00.000Z";
const run = (over: Partial<RunView> = {}): RunView =>
  ({
    id: "r1", url: "https://joesplumbing.com", status: "awaiting_confirm", isTrial: true, goal: "auto", resolvedGoal: null, ratios: ["4:5"], staticCount: 10, motionCount: 0,
    extraction, corrections: null, logoUrl: null, brandProfileId: null, confirmDeadline: new Date(Date.parse(NOW) + 30_000).toISOString(), serverNow: NOW,
    confirmedAt: null, firstAdAt: null, completedAt: null, createdAt: NOW, error: null, retriesLeft: 3, creditsReserved: 0, ads: [], bonus: null, bonusPending: false, ...over,
  }) as unknown as RunView;
const review = () => renderToStaticMarkup(createElement(ExtractionReview, { run: run(), extraction, onChanged: () => undefined }));

describe("the 'what Ozzy found' screen", () => {
  const html = review();
  it("leads with the summary in plain words, before any button", () => {
    expect(html).toContain("Here&#x27;s what Ozzy found");
    for (const label of ["What you sell", "Who it&#x27;s for", "What your ads will say", "Your ads send people to", "What your ads are for"]) expect(html).toContain(label);
    for (const fact of ["Joe&#x27;s Plumbing", "joesplumbing.com", "Same-day plumbing repairs.", "Homeowners in Austin", "Waiting all day for a plumber", "joesplumbing.com/services", "Get enquiries"]) expect(html).toContain(fact);
    expect(html.indexOf('data-testid="confirm-summary"')).toBeGreaterThan(-1);
    expect(html.indexOf('data-testid="confirm-summary"')).toBeLessThan(html.indexOf('data-testid="confirm-primary"'));
  });
  it("has exactly ONE primary button, worded 'Looks right, make my ads'", () => {
    expect(html.match(/data-testid="confirm-primary"/g)).toHaveLength(1);
    expect(html.match(/Looks right, make my ads/g)).toHaveLength(1);
    expect(html).not.toMatch(/Retry|Continue/);
  });
  it("is not a wall of fields: no inputs until 'Change something' is tapped, and colours are swatches only", () => {
    expect(html).toContain("Change something");
    expect(html).not.toContain("data-testid=\"confirm-changes\"");
    expect(html).not.toMatch(/<textarea|<input/);
    expect(html.replace(/ style="[^"]*"/g, "")).not.toMatch(/#1A73E8|#FFC107|\bInter\b/); // the swatch colour is a style, never visible text
    expect(html.match(/ style="background-color:#/g)).toHaveLength(2);
    expect(html).toContain("and 1 more"); // 4 worries: 3 shown, the rest counted
  });
  it("uses no developer or marketing-theory words", () => {
    expect(html.replace(/<style[\s\S]*?<\/style>/g, "")).not.toMatch(BANNED);
  });
  it("phones get a sticky bottom bar with safe-area padding; it sits inline from md up", () => {
    const bar = html.match(/<div data-testid="confirm-bar" class="([^"]*)"/)?.[1] ?? "";
    expect(bar).toMatch(/\bfixed\b/);
    expect(bar).toMatch(/\binset-x-0\b/);
    expect(bar).toMatch(/\bbottom-0\b/);
    expect(bar).toContain("env(safe-area-inset-bottom)");
    expect(bar).toMatch(/md:static/);
    // the button lives in that bar (one button, not a second copy), and the page leaves room so the bar covers nothing
    expect(html.indexOf('data-testid="confirm-bar"')).toBeLessThan(html.indexOf('data-testid="confirm-primary"'));
    expect(html).toMatch(/pb-36 md:pb-0/);
  });
  it("the countdown is one calm line the owner can pause", () => {
    expect(html).toMatch(/Starting in \d+s\./);
    expect(html).toMatch(/<button[^>]*>\s*Pause\s*<\/button>/);
    const paused = renderToStaticMarkup(createElement(ConfirmCountdown, { seconds: 12, paused: true, onPause: () => undefined }));
    expect(paused).toContain("Paused. Tap the button when you&#x27;re ready.");
    expect(paused).not.toMatch(/Pause\s*<\/button>|Starting in/);
    expect(renderToStaticMarkup(createElement(ConfirmCountdown, { seconds: null, paused: false, onPause: () => undefined }))).toBe("");
  });
  it("auto-start is gated on one 'paused' flag that Pause and Change something both set, and the server is told to keep waiting", () => {
    const code = src("extraction-review.tsx");
    expect(code).toMatch(/const editing = focused \|\| dialogOpen \|\| changing \|\| paused/);
    expect(code).toMatch(/onPause=\{\(\) => setPaused\(true\)\}/);
    expect(code).toContain("/hold");
  });
});

describe("Change something (the editors)", () => {
  const draft = { audience: "Homeowners", mainOffer: "Repairs", pains: ["Slow plumbers"], landingPage: "https://joesplumbing.com", goal: "leads" as const };
  const html = renderToStaticMarkup(createElement(ConfirmChanges, { draft, sources: extraction.pains, onChange: () => undefined, onDone: () => undefined }));
  it("asks in the owner's words", () => {
    for (const label of ["What you sell", "Who it&#x27;s for", "What your customers worry about", "The page your ads send people to", "What your ads are for", "Get enquiries", "Let Ozzy choose", "Sell online"]) expect(html).toContain(label);
    expect(html).not.toMatch(BANNED);
    expect(html).not.toMatch(/>Auto<|Leads<|Awareness<|Traffic</);
  });
});

describe("Ask Ozzy to look again", () => {
  it("is a quiet link, not a second big button, and never says retry or extraction", () => {
    const html = renderToStaticMarkup(createElement(RetryExtractionDialog, { runId: "r1", retriesLeft: 3, onDone: () => undefined, onOpenChange: () => undefined }));
    expect(html).toContain("Ask Ozzy to look again");
    expect(html).not.toMatch(BANNED);
    expect(src("retry-extraction-dialog.tsx")).not.toMatch(/Retry extraction|agent/i);
  });
});

describe("progress: reading, writing, drawing", () => {
  const reading = renderToStaticMarkup(createElement(RunProgress, { phase: "extracting", domain: "joesplumbing.com", since: null }));
  const writing = renderToStaticMarkup(createElement(RunProgress, { phase: "planning", domain: "joesplumbing.com", since: null }));
  it("one calm block with the three real step labels and the one honest 'you can leave' line", () => {
    for (const html of [reading, writing]) {
      for (const s of PROGRESS_STEPS) expect(html).toContain(s.label);
      expect(html).toContain(LEAVE_LINE);
      expect(html.match(/<h2/g)).toHaveLength(1);
    }
    expect(reading).toMatch(/<h2[^>]*>Reading your website<\/h2>/);
    expect(writing).toMatch(/<h2[^>]*>Writing your ads<\/h2>/);
    expect(reading).toContain('aria-current="step"');
  });
  it("only promises what is true: the page is saved, no email promise, no time promise, no timer", () => {
    expect(LEAVE_LINE).toBe("You can leave this page and come back; your ads will be here.");
    for (const html of [reading, writing]) expect(html).not.toMatch(/email you|usually|minutes?\b|target|\d:\d\d|First ad in/i);
  });
  it("the strip above the filling gallery names the step; the count stays in the pack card below it", () => {
    const html = renderToStaticMarkup(createElement(RunCompanion));
    expect(html).toContain("Drawing your ads");
    expect(html).toContain(LEAVE_LINE);
    expect(html).not.toMatch(/target|\d:\d\d|First ad in/i);
    expect(readyLine(3, 10)).toBe("3 of 10 ready");
  });
  it("maps the run to the step that is really running; the check screen and the end have none", () => {
    const base = { ads: [], extraction: null };
    expect(currentProgressStep({ ...base, status: "extracting" })).toBe("reading");
    expect(currentProgressStep({ ...base, status: "awaiting_confirm" })).toBe("reading");
    expect(currentProgressStep({ ...base, status: "awaiting_confirm", extraction })).toBeNull();
    expect(currentProgressStep({ ...base, status: "queued" })).toBe("writing");
    expect(currentProgressStep({ ads: [{ status: "rendering" }] as never, extraction, status: "generating" })).toBe("drawing");
    expect(currentProgressStep({ ads: [{ status: "ready" }] as never, extraction, status: "completed" })).toBeNull();
  });
  it("the 'First ad in 2:38' timer is gone for good", () => {
    expect(existsSync(join(__dirname, "..", "first-ad-timer.tsx"))).toBe(false);
    for (const f of ["run-screen.tsx", "run-companion.tsx", "run-progress.tsx", "ad-gallery.tsx"]) expect(src(f)).not.toMatch(/first-ad-timer|FirstAdTimer|target/);
  });
});

describe("failed run: a plain reason and ONE Try again", () => {
  it("a site we could not read keeps the website box, with one Try again", () => {
    const html = renderToStaticMarkup(createElement(RunRetryForm, { url: "https://joesplumbing.com", runId: "r1", siteHint: true }));
    expect(html.match(/Try again/g)).toHaveLength(1);
    expect(html).toContain('id="retry-url"');
  });
  it("any other failure is just the one button", () => {
    const html = renderToStaticMarkup(createElement(RunRetryForm, { url: "https://joesplumbing.com", runId: "r1", siteHint: false }));
    expect(html.match(/Try again/g)).toHaveLength(1);
    expect(html).not.toContain("<input");
  });
});

describe("back from checkout on the pack page", () => {
  const banner = (search: string, state?: "paid" | "pending" | "failed") => {
    const ret = parsePackReturn(search);
    return ret ? renderToStaticMarkup(createElement(PackReturnBanner, { ret, state, onClose: () => undefined })) : "";
  };
  it("editor pass: 'Payment received' and what to do next (the editor still opens from ?ad=)", () => {
    const html = banner("?checkout=success&bought=editor_pass&ad=ad7&session_id=cs_test_1");
    expect(html).toContain("Payment received");
    expect(html).toMatch(/edit your ads for the next 30 days/);
    expect(html).toContain("Tap Edit under any ad.");
    expect(html).toContain('aria-label="Close"');
    expect(src("run-screen.tsx")).toMatch(/openEditAdId = qs\.get\("bought"\) === "editor_pass"/);
  });
  it("any other purchase kind: one 'Payment received' banner with one next step", () => {
    for (const kind of ["starter", "credits_50", "ad_department"]) {
      const html = banner(`?checkout=success&bought=${kind}`);
      expect(html).toContain("Payment received");
      expect(html).toContain('href="/ads/app"');
      expect(html).toContain("Make more ads");
      expect(html.match(/<a /g)).toHaveLength(1);
    }
  });
  it("never says 'Payment received' unless the server really saw the payment", () => {
    const pending = banner("?checkout=success&bought=editor_pass", "pending");
    expect(pending).not.toContain("Payment received");
    expect(pending).toContain("still confirming");
    expect(banner("?checkout=success&bought=editor_pass", "failed")).not.toContain("Payment received");
    expect(readFileSync(join(process.cwd(), "src/app/ads/runs/[id]/page.tsx"), "utf8")).toContain("checkoutReturnState(sync)");
  });
  it("a cancelled checkout shows ONE plain line and nothing else new", () => {
    for (const search of ["?checkout=canceled", "?checkout=canceled&ad=ad7", "?checkout=cancelled"]) {
      const html = banner(search);
      expect(html).toContain("No payment was made. Your ads are still here.");
      expect(html).not.toMatch(/Payment received|<a |\$\d|plan|unlock/i);
      expect(html.match(/<p[ >]/g)).toHaveLength(1);
    }
    expect(CANCELED_LINE).toBe("No payment was made. Your ads are still here.");
  });
  it("the $9 unlock keeps its own thank-you card (no second banner); a plain visit shows nothing", () => {
    expect(parsePackReturn("?checkout=success&bought=unlock_pack&session_id=cs_test_1")).toBeNull();
    expect(parsePackReturn("")).toBeNull();
    expect(parsePackReturn("?checkout=success")).toBeNull();
    expect(src("run-screen.tsx")).toContain('get("bought") === "unlock_pack"');
  });
  it("the return params are cleared from the address bar, so a refresh shows nothing", () => {
    const code = src("run-screen.tsx");
    expect(code).toContain("window.history.replaceState");
    expect(code).toContain("RETURN_PARAMS");
    expect(packReturnBanner({ type: "paid", bought: "starter", adId: null }).headline).toBe("Payment received");
  });
});

describe("one status at a time on the pack page", () => {
  it("the old four-bar rail and the awareness words are not on the early screens", () => {
    for (const f of ["run-companion.tsx", "run-progress.tsx", "extraction-review.tsx", "confirm-summary.tsx", "confirm-changes.tsx"]) expect(src(f)).not.toMatch(/STAGE_RAIL|Ozzy's notes|Top pains|Awareness/);
  });
});
