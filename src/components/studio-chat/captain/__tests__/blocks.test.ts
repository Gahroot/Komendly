// Captain cards: static markup for every block kind, the live checklist, suggestions and the pure copy helpers.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { captainBlockSchema, EVIDENCE_LEVELS, type CaptainBlock } from "@/lib/captain/contracts";
import { CaptainBlocks, CaptainBlockView } from "../blocks";
import { AwayStrip, CaptainBar } from "../captain-bar";
import { decisionErrorMessage, EVIDENCE_LABEL, expiresIn, formatMoney, needsConfirm, noteParts, readErrorMessage, safeHref, shownProposalStatus } from "../format";
import { CaptainSteps } from "../steps";
import { connectView } from "../../google-connect";
import { CaptainStarters, CaptainSuggestions } from "../suggestions";

const text = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const render = (b: CaptainBlock) => renderToStaticMarkup(createElement(CaptainBlockView, { b: captainBlockSchema.parse(b) }));
const range = { since: "2026-12-01", until: "2026-12-16", label: "This month" };

describe("metrics", () => {
  const b: CaptainBlock = {
    kind: "metrics", id: "m1", title: "This month so far (sample data)", range, source: "meta",
    items: [
      { label: "Spent", value: "$184.20", evidence: "measured", delta: "+12% vs last month", deltaTone: "bad" },
      { label: "Leads", value: "8", evidence: "reported", delta: "+3", deltaTone: "good" },
      { label: "Paying customers", value: "Unknown", raw: null, evidence: "unknown", hint: "Connect Stripe to see payments" },
    ],
    coverage: { complete: false, note: "2 campaigns didn't load." },
  };
  it("shows every value with its evidence words, deltas with a direction word and the coverage note", () => {
    const t = text(render(b));
    expect(t).toContain("$184.20");
    expect(t).toContain("Evidence: Measured");
    expect(t).toContain("Evidence: Meta reported");
    expect(t).toContain("Evidence: Unknown");
    expect(t).toContain("Worse: +12% vs last month");
    expect(t).toContain("Better: +3");
    expect(t).toContain("treat these totals as a minimum. 2 campaigns didn't load.");
    expect(t).toMatch(/This month ?, from Meta/);
  });
  it("has a label for every evidence level", () => {
    for (const level of EVIDENCE_LEVELS) expect(EVIDENCE_LABEL[level]).toBeTruthy();
    expect(EVIDENCE_LABEL.owner_reported).toBe("You told me");
    expect(EVIDENCE_LABEL.linked_payment).toBe("Linked payment");
  });
  it("marks estimates and unknowns as soft (dashed)", () => {
    const html = render({ ...b, items: [{ label: "Cost per booking", value: "$41", evidence: "estimate" }] } as CaptainBlock);
    expect(html).toContain('data-level="estimate" data-soft=""');
  });
});

describe("table", () => {
  it("renders a scrollable, keyboard-reachable table with row headers and right-aligned numbers", () => {
    const html = render({ kind: "table", id: "t1", title: "Campaigns", source: "meta", columns: [{ key: "name", label: "Campaign", align: "left" }, { key: "spend", label: "Spent", align: "right" }], rows: [{ name: "Spring promo", spend: "$90" }, { name: "Retarget" }], note: "Sample data" });
    expect(html).toContain('role="region"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('<th scope="row"');
    expect(text(html)).toContain("Retarget Unknown");
    expect(html).toContain("cpt-num text-right");
    expect(html).toContain('data-testid="table-stacked"'); // phones: every column stacked under the row name
  });
  it("says so when there are no rows", () => {
    expect(text(render({ kind: "table", id: "t2", title: "Leads", source: "komendly", columns: [{ key: "a", label: "A", align: "left" }], rows: [] }))).toContain("No rows for this period.");
  });
});

describe("ads", () => {
  it("renders cards with badge words, evidence per metric, and a placeholder for missing or non-https images", () => {
    const html = render({
      kind: "ads", id: "a1", title: "Your ads", source: "meta",
      items: [
        { id: "1", name: "Before/after kitchen", campaign: "Spring promo", imageUrl: "https://example.invalid/a.jpg", badge: "best", metrics: [{ label: "Leads", value: "5", evidence: "reported" }, { label: "Booked", value: "2", evidence: "owner_reported" }, { label: "Paid", value: "$1,200", evidence: "linked_payment" }] },
        { id: "2", name: "Discount carousel", badge: "cut", metrics: [{ label: "Spent", value: "$60", evidence: "measured" }] },
      ],
    });
    const t = text(html);
    expect(t).toContain("Best");
    expect(t).toContain("Cut");
    expect(t).toContain("Evidence: You told me");
    expect(t).toContain("Evidence: Linked payment");
    expect(t).toContain("No preview");
    expect(html).toContain('src="https://example.invalid/a.jpg"');
    expect(html).toMatch(/referrer[pP]olicy="no-referrer"/);
  });
});

describe("proposal", () => {
  const p: CaptainBlock = {
    kind: "proposal", id: "p1", proposalId: "evt_1", action: "launch", title: "Launch 3 ads for bookings", summary: "Sample data.",
    details: [{ label: "Daily maximum", value: "$20.00" }, { label: "Days", value: "14" }],
    consentText: "I approve a Meta campaign with a hard daily maximum of $20.00 for 14 days.",
    expiresAt: new Date(Date.now() + 5 * 3600_000).toISOString(), status: "pending",
  };
  it("shows the exact consent text, expiry and Approve/Decline (disabled until the live status is read)", () => {
    const html = render(p);
    const t = text(html);
    expect(t).toContain("I approve a Meta campaign with a hard daily maximum of $20.00 for 14 days.");
    expect(t).toMatch(/Expires in [45] h/);
    expect(t).toContain("Checking the latest status");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Approve<\/button>/);
    expect(html).toContain('id="proposal-evt_1"');
  });
  it("an expired proposal has no buttons and says nothing changed", () => {
    const html = render({ ...p, expiresAt: "2026-01-01T00:00:00Z" } as CaptainBlock);
    expect(html).not.toContain(">Approve<");
    expect(html).toContain('data-status="expired"');
  });
  it("live status beats the written one; pending ages into expired by the clock", () => {
    const now = Date.parse("2026-12-17T12:00:00Z");
    expect(shownProposalStatus("executed", "pending", "2026-12-17T10:00:00Z", now)).toBe("executed");
    expect(shownProposalStatus(null, "pending", "2026-12-17T10:00:00Z", now)).toBe("expired");
    expect(shownProposalStatus("pending", "pending", "2026-12-18T10:00:00Z", now)).toBe("pending");
  });
  it("launch and limits need a second confirm; change and delegate don't", () => {
    expect([needsConfirm("launch"), needsConfirm("limits"), needsConfirm("change"), needsConfirm("delegate")]).toEqual([true, true, false, false]);
  });
  it("plain messages for every failure", () => {
    expect(decisionErrorMessage({ status: 401, error: "" })).toMatch(/sign-in has expired/);
    expect(decisionErrorMessage({ status: 403, error: "" })).toMatch(/Only the workspace owner/);
    expect(decisionErrorMessage({ status: 404, error: "" })).toMatch(/can't find this proposal/);
    expect(decisionErrorMessage({ status: 409, error: "" })).toMatch(/already decided/);
    expect(decisionErrorMessage({ status: 503, error: "" })).toMatch(/Nothing changed/);
    expect(decisionErrorMessage({ status: 0, error: "You seem to be offline." })).toBe("You seem to be offline.");
    expect(readErrorMessage({ status: 500, error: "" }, "Ozzy's notes")).toBe("Komendly couldn't load Ozzy's notes just now. Try again in a minute.");
  });
});

describe("objective, work, notice", () => {
  it("objective shows target, date, budget and progress words", () => {
    const t = text(render({ kind: "objective", id: "o1", title: "20 bookings in January (sample)", target: "20 bookings", byDate: "2027-01-31", budget: "$300 a month", progress: [{ label: "Pick best ads", status: "done" }, { label: "Make 3 new ads", status: "running" }, { label: "Launch", status: "next" }, { label: "Stripe", status: "blocked", detail: "Not connected" }] }));
    expect(t).toContain("20 bookings");
    expect(t).toContain("$300 a month");
    expect(t).toMatch(/Done .*Now .*Next .*Blocked/);
  });
  it("work shows the status word and only safe links", () => {
    expect(text(render({ kind: "work", id: "w", target: "video", label: "15s promo", status: "ready", href: "/studio/abc" }))).toContain("Ready Watch the video");
    expect(render({ kind: "work", id: "w", target: "ads", label: "Ads", status: "failed", href: "javascript:alert(1)" })).not.toContain("javascript:");
  });
  it("notice has a tone word for screen readers and an action link", () => {
    const html = render({ kind: "notice", id: "n", tone: "blocked", text: "Meta needs reconnecting.", action: { label: "Reconnect", href: "/ads/meta" } });
    expect(text(html)).toContain("Blocked: Meta needs reconnecting.");
    expect(html).toContain('href="/ads/meta"');
  });
  it("CaptainBlocks renders nothing for no blocks", () => {
    expect(renderToStaticMarkup(createElement(CaptainBlocks, { blocks: [] }))).toBe("");
  });
});

describe("steps, suggestions, bar", () => {
  const steps = [
    { id: "1", label: "Reading your Meta results", status: "done" as const },
    { id: "2", label: "Matching inquiries to payments", status: "running" as const },
    { id: "3", label: "Checking Stripe", status: "failed" as const, detail: "Stripe isn't connected" },
  ];
  it("live: checklist with a polite status line naming the running step", () => {
    const html = renderToStaticMarkup(createElement(CaptainSteps, { steps, live: true }));
    expect(text(html)).toContain("1 of 3 done");
    expect(html).toMatch(/role="status" aria-live="polite">Matching inquiries to payments</);
    expect(text(html)).toContain("Failed");
  });
  it("finished: one collapsed toggle", () => {
    const html = renderToStaticMarkup(createElement(CaptainSteps, { steps, live: false }));
    expect(text(html)).toContain("Checked 3 things, 1 failed");
    expect(html).toContain('aria-expanded="false"');
  });
  it("suggestions are buttons; starters include the four ads prompts", () => {
    expect(renderToStaticMarkup(createElement(CaptainSuggestions, { items: ["Pause the worst ad"], disabled: false, onSend: () => undefined }))).toContain("<button");
    const t = text(renderToStaticMarkup(createElement(CaptainStarters, { variant: "list", onPick: () => undefined })));
    for (const s of ["How are my ads doing this month?", "Which ads brought paying customers?", "Make 3 new ads from my best one", "Plan next month with $300"]) expect(t).toContain(s);
  });
  it("bar: off renders nothing, errors say so with a retry", () => {
    const noop = () => undefined;
    expect(renderToStaticMarkup(createElement(CaptainBar, { result: { status: "off" }, onOpen: noop, onRetry: noop }))).toBe("");
    expect(text(renderToStaticMarkup(createElement(CaptainBar, { result: { status: "error", message: "Komendly couldn't load Ozzy's notes just now." }, onOpen: noop, onRetry: noop })))).toContain("Try again");
  });
  it("away strip renders nothing before hydration and nothing when empty", () => {
    expect(renderToStaticMarkup(createElement(AwayStrip, { away: { since: null, items: [] } }))).toBe("");
  });
});

describe("helpers", () => {
  it("noteParts turns in-app paths into worded links, never a raw path or a repeated label", () => {
    expect(noteParts("This needs 45 credits and you have 28. Nothing was charged. Get credits: /ads/billing")).toEqual([
      { text: "This needs 45 credits and you have 28. Nothing was charged. " }, { text: "Get credits", href: "/ads/billing" },
    ]);
    expect(noteParts("Started: 6 ads. Follow along: /ads/runs/r1")).toEqual([{ text: "Started: 6 ads. " }, { text: "Open the pack", href: "/ads/runs/r1" }]);
    expect(noteParts("Turn it back on on your team page (/ads/team) first.")).toEqual([{ text: "Turn it back on on your team page (" }, { text: "/ads/team", href: "/ads/team" }, { text: ") first." }]);
  });
  it("expiresIn rounds down and says expired", () => {
    const now = Date.parse("2026-12-17T12:00:00Z");
    expect(expiresIn("2026-12-17T12:30:30Z", now).text).toBe("Expires in 30 min");
    expect(expiresIn("2026-12-20T12:00:00Z", now).text).toBe("Expires in 3 days");
    expect(expiresIn("2026-12-17T11:00:00Z", now)).toEqual({ expired: true, text: "Expired" });
  });
  it("safeHref allows same-site paths and https only", () => {
    expect(safeHref("/ads/runs/1")).toBe("/ads/runs/1");
    expect(safeHref("//evil.example")).toBeNull();
    expect(safeHref("javascript:alert(1)")).toBeNull();
    expect(safeHref("https://komendly.com")).toBe("https://komendly.com");
  });
  it("formatMoney uses minor units and the currency's own decimals", () => {
    expect(formatMoney(30000, "USD")).toMatch(/300/);
    expect(formatMoney(3000, "JPY")).toMatch(/3,000/);
    expect(formatMoney(500, null)).toBe("5 in your ad account's currency");
  });
});

describe("Google Ads in the chat", () => {
  const notice = (href: string) => render({ kind: "notice", id: "n1", tone: "warning", text: "Google Ads isn't connected yet.", action: { label: "Google Ads setup", href } });
  it("opens the setup in the chat instead of leaving for the guide", () => {
    const html = notice("/ads/app/help/google-ads");
    expect(html).toMatch(/<button[^>]*aria-haspopup="dialog"[^>]*>Google Ads setup<\/button>/);
    expect(html).not.toContain("<a ");
  });
  it("keeps every other page a link", () => expect(notice("/ads/billing")).toContain('<a href="/ads/billing"'));
  it("shows the screen that fits the connection", () => {
    const manager = { mode: "manager" as const, customerId: "1" }, oauth = { mode: "oauth" as const, customerId: "1" };
    expect(connectView(null, "ready")).toBe("connect");
    expect(connectView(manager, null)).toBe("ready");
    expect(connectView(manager, "account")).toBe("ready"); // no picker without a Google sign-in
    expect(connectView(oauth, null)).toBe("ready");
    expect(connectView(oauth, "account")).toBe("account");
    expect(connectView({ mode: "oauth", customerId: undefined }, null)).toBe("account");
    expect(connectView(manager, "connect")).toBe("connect");
  });
});
