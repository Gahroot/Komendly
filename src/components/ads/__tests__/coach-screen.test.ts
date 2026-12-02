// Ozzy Ad Coach, every state it can be in (static markup of the presentational screen; the network and polling live in CoachApp):
// loading, load error, locked (trial, free check-up used, daily limit), empty with example questions and the pinned composer,
// files chosen, sending, Ozzy thinking, result, failed.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CoachAccess } from "@/lib/ads/coach/access";
import { SAMPLE_VERDICT } from "@/lib/ads/coach/sample";
import type { CoachHome, CoachReviewView } from "@/lib/ads/coach/view";
import { CoachScreen, type CoachScreenProps } from "../coach/coach-app";
import { COACH_COPY, COACH_EXAMPLE_QUESTIONS } from "../coach/coach-helpers";

const noop = () => undefined;
const esc = (t: string) => t.replace(/'/g, "&#x27;");
const BANNED = /unlimited|awareness|funnel|\bCTR\b|\bROI\b|guarantee|\| Komendly|impressions/i;

const access = (a: Partial<CoachAccess> & { mode: CoachAccess["mode"] }): CoachAccess => a as CoachAccess;
const home = (a: CoachAccess, reviews: CoachReviewView[] = []): CoachHome => ({ access: a, reviews, defaultUrl: null });
const review = (over: Partial<CoachReviewView> = {}): CoachReviewView => ({ id: "r1", status: "ready", kind: "screenshots", note: null, fileCount: 1, verdict: SAMPLE_VERDICT, error: null, moreRunId: null, createdAt: "2026-12-01T10:00:00.000Z", ...over });
const screen = (over: Partial<CoachScreenProps> = {}) =>
  renderToStaticMarkup(
    createElement(CoachScreen, {
      home: home(access({ mode: "unlimited", canReview: true, reason: "ok" })),
      loadError: null, current: null, files: [], note: "", error: null, failedSend: false, busy: null, drag: false, askUrl: false, url: "",
      on: { addFiles: noop, removeFile: noop, setNote: noop, setDrag: noop, setUrl: noop, submit: noop, more: noop, newCheckup: noop, open: noop, reload: noop },
      ...over,
    }),
  );
const gold = (html: string) => (html.match(/spellbar__cta/g) ?? []).length;

describe("loading and load error", () => {
  it("loading: the header and skeleton blocks, busy, nothing else", () => {
    const out = screen({ home: null });
    expect(out).toContain("How are your ads doing?");
    expect(out).toContain('aria-busy="true"');
    expect(out).toContain('data-slot="skeleton"');
    expect(out).not.toContain("Past check-ups");
  });
  it("load error: says so in place with ONE Try again (it used to spin forever)", () => {
    const out = screen({ home: null, loadError: "Something went wrong. Try again." });
    expect(out).toContain('role="alert"');
    expect(out).toContain("Something went wrong. Try again.");
    expect(out).toContain("Try again");
    expect(gold(out)).toBe(1);
  });
});

describe("locked", () => {
  it("trial: what it does in one line, ONE plain button to the plans, the example is folded away and marked EXAMPLE", () => {
    const out = screen({ home: home(access({ mode: "sample", canReview: false, reason: "trial" })) });
    expect(out).toContain(esc(COACH_COPY.sampleLocked));
    expect(out).toContain(esc(COACH_COPY.line));
    expect(out).toContain('href="/ads/pricing"');
    expect(out).toContain(">See the plans<");
    expect(gold(out)).toBe(1);
    expect(out).toContain("<details");
    expect(out).not.toMatch(/<details[^>]* open/);
    expect(out).toContain(">Example<");
    expect(out).not.toContain("Add screenshots");
    expect(out).not.toContain("fixed inset-x-0");
  });
  it("trial example uses everyday words for the numbers", () => {
    const out = screen({ home: home(access({ mode: "sample", canReview: false, reason: "trial" })) });
    expect(out).toContain("2.1% click rate");
    expect(out).toContain("Seen 4.6 times by each person");
  });
  it("free check-up used: one line and the one button to the plans, no composer", () => {
    const out = screen({ home: home(access({ mode: "one_free", canReview: false, reason: "free_used" })) });
    expect(out).toContain(esc(COACH_COPY.freeUsed));
    expect(out).toContain('href="/ads/pricing"');
    expect(gold(out)).toBe(1);
    expect(out).not.toContain("Add screenshots");
  });
  it("daily limit keeps its exact line and offers no purchase", () => {
    const out = screen({ home: home(access({ mode: "unlimited", canReview: false, reason: "daily_limit" })) });
    expect(out).toContain(esc("That's 10 check-ups today. Ozzy will be ready for more tomorrow."));
    expect(out).not.toContain("/ads/pricing");
    expect(gold(out)).toBe(0);
  });
  it("past check-ups stay reachable when locked", () => {
    const out = screen({ home: home(access({ mode: "one_free", canReview: false, reason: "free_used" }), [review()]) });
    expect(out).toContain("Past check-ups");
    expect(out).toContain("Winner found");
    expect(out).toContain("min-h-14");
  });
});

describe("empty", () => {
  const out = screen();
  it("three steps in plain words, 3 to 4 example questions as 44px buttons", () => {
    for (const s of COACH_COPY.steps) expect(out).toContain(esc(s));
    expect(COACH_EXAMPLE_QUESTIONS.length).toBeGreaterThanOrEqual(3);
    expect(COACH_EXAMPLE_QUESTIONS.length).toBeLessThanOrEqual(4);
    for (const q of COACH_EXAMPLE_QUESTIONS) expect(out).toContain(`>${q}</button>`);
    expect(out).toContain("Which of my ads should I keep?");
    expect(out).toContain("Why did my ad get few clicks?");
    expect(out).toContain("What should I post this week?");
    expect(out).toContain("min-h-11");
  });
  it("the composer is pinned to the bottom on phones and a normal block from sm up", () => {
    expect(out).toContain("fixed inset-x-0 bottom-0");
    expect(out).toContain("sm:static");
    expect(out).toContain("env(safe-area-inset-bottom)");
  });
  it("one gold button: Add screenshots. The optional note is labelled and keeps the 160 limit", () => {
    expect(gold(out)).toBe(1);
    expect(out).toContain("Add screenshots");
    expect(out).not.toContain("Check my ads");
    expect(out).toContain('maxLength="160"');
    expect(out).toContain('for="coach-note"');
    expect(out).toContain(esc(COACH_COPY.limitsHint));
  });
  it("a tapped example is shown as chosen", () => {
    const picked = screen({ note: "Which of my ads should I keep?" });
    expect(picked).toContain('aria-pressed="true"');
    expect(out).not.toContain('aria-pressed="true"');
  });
  it("the one-free-check-up plan says so", () => {
    expect(screen({ home: home(access({ mode: "one_free", canReview: true, reason: "ok" })) })).toContain(esc(COACH_COPY.oneFreeNote));
  });
});

describe("files chosen, sending, and a failed send", () => {
  const files = [{ name: "ads.png", size: 1_500_000 }];
  it("the gold button becomes Check my ads; Add more is quiet; each file can be removed (44px)", () => {
    const out = screen({ files });
    expect(out).toContain("Check my ads");
    expect(out).toContain("Add more");
    expect(out).toContain('aria-label="Remove ads.png"');
    expect(out).toContain("size-11");
    expect(out).toContain("1.4 MB");
    expect(gold(out)).toBe(1);
  });
  it("sending: the button says so and is disabled", () => {
    const out = screen({ files, busy: "uploading" });
    expect(out).toContain(esc("Sending your files to Ozzy…"));
    expect(out).toMatch(/disabled=""[^>]*>Sending/);
  });
  it("a problem with the files shows in place, above the button, as an alert", () => {
    const out = screen({ files, error: "Each screenshot can be up to 8 MB." });
    expect(out).toContain('role="alert"');
    expect(out).toContain("Each screenshot can be up to 8 MB.");
  });
  it("a failed send keeps the files and the button says Try again", () => {
    const out = screen({ files, error: "The upload didn't finish.", failedSend: true });
    expect(out).toContain(">Try again<");
    expect(out).not.toContain(">Check my ads<");
  });
});

describe("Ozzy thinking, result, failed", () => {
  it("queued and working: a real label from the status, a polite live region, a skeleton, no percentage and no composer", () => {
    for (const [status, line] of [["queued", COACH_COPY.queued], ["working", COACH_COPY.working]] as const) {
      const out = screen({ current: review({ status, verdict: null }) });
      expect(out).toContain(esc(line));
      expect(out).toContain('role="status"');
      expect(out).toContain('aria-busy="true"');
      expect(out).toContain('data-slot="skeleton"');
      expect(out).not.toMatch(/\d+%"/);
      expect(out).not.toContain("fixed inset-x-0");
    }
  });
  it("result: answer first, then what to do, then the ads one by one, then the winner with the one gold button", () => {
    const out = screen({ current: review() });
    const at = (t: string) => out.indexOf(t);
    expect(at("One ad is carrying the account")).toBeGreaterThan(0);
    expect(at("Do this next")).toBeGreaterThan(at("One ad is carrying the account"));
    expect(at("Your ads, one by one")).toBeGreaterThan(at("Do this next"));
    expect(at("Your winner")).toBeGreaterThan(at("Your ads, one by one"));
    expect(out).toContain("Make 5 more like the winner");
    expect(out).toContain(esc(COACH_COPY.moreHelp));
    expect(out).toContain("Start a new check-up");
    expect(out).toContain("it&#x27;s his opinion, not a promise".replace("it", "It"));
    expect(gold(out)).toBe(1);
    expect(out).not.toContain(">Example<");
  });
  it("result with the new ads already made: a link, not a second purchase button", () => {
    const out = screen({ current: review({ moreRunId: "run9" }) });
    expect(out).toContain('href="/ads/runs/run9"');
    expect(out).not.toContain("Make 5 more like the winner");
  });
  it("the website is asked for only when needed, in a labelled field", () => {
    const out = screen({ current: review(), askUrl: true, error: "What's your website? Ozzy needs it to make the new ads." });
    expect(out).toContain('for="coach-more-url"');
    expect(out).toContain('role="alert"');
  });
  it("failed: what happened, a tip, and ONE Try again", () => {
    const out = screen({ current: review({ status: "failed", verdict: null, error: "Ozzy couldn't find ad names and numbers in that file." }) });
    expect(out).toContain(esc(COACH_COPY.failedTitle));
    expect(out).toContain("Ozzy couldn&#x27;t find ad names and numbers in that file.");
    expect(out).toContain(esc(COACH_COPY.failedTip));
    expect(out).toContain('role="alert"');
    expect(out).toContain(">Try again<");
    expect(gold(out)).toBe(1);
  });
  it("failed with no reason from the server still gives a tip", () => {
    expect(screen({ current: review({ status: "failed", verdict: null, error: null }) })).toContain(esc(COACH_COPY.failedTip));
  });
});

describe("words and rules", () => {
  const states = [
    screen({ home: home(access({ mode: "sample", canReview: false, reason: "trial" })) }),
    screen({ home: home(access({ mode: "one_free", canReview: false, reason: "free_used" })) }),
    screen({ home: home(access({ mode: "unlimited", canReview: false, reason: "daily_limit" })) }),
    screen(),
    screen({ files: [{ name: "a.png", size: 1000 }] }),
    screen({ current: review() }),
    screen({ current: review({ status: "working", verdict: null }) }),
    screen({ current: review({ status: "failed", verdict: null }) }),
  ];
  it("no banned words and no promised results in any state", () => {
    for (const out of states) {
      expect(out).not.toMatch(BANNED);
      expect(out).not.toMatch(/more (leads|sales|customers|bookings) (are )?(guaranteed|coming)|guaranteed|will (double|triple)/i);
    }
  });
  it("the real limits are still the ones shown", () => {
    expect(COACH_COPY.limitsHint).toBe("Up to 5 screenshots, or one CSV or Excel report.");
    expect(COACH_COPY.dailyLimit).toBe("That's 10 check-ups today. Ozzy will be ready for more tomorrow.");
  });
  it("the page title is the plain name, never with the site name added", () => {
    const page = readFileSync(join(process.cwd(), "src/app/ads/coach/page.tsx"), "utf8");
    expect(page).toContain('title: { absolute: "Ozzy Ad Coach" }');
    expect(page).not.toContain("| Komendly");
  });
});
