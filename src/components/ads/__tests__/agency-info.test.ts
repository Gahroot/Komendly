// /ads/agency: a plain page for people not on the Agency plan (not a 404), the short Agency header with one primary
// action, a 4-question FAQ with cancel/refund first, and a client board with no banned words. Terms come from billing-config.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AgencyHeader, AgencyLocked, agencyFaq } from "../agency/agency-info";
import { AgencyBoard } from "../agency/agency-board";
import { getPlan } from "@/lib/ads/billing-config";
import type { RowView } from "@/lib/customer-intel/agency";

const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const BANNED = [/unlimited/i, /autopilot/i, /20x|50x/i, /stacked value/i, /website2ads/i, /one[- ]click publish/i, /guarantee[ds]? (leads|sales|roi)/i, /\| Komendly/, /credit/i];

describe("AgencyLocked (signed in, not on the Agency plan)", () => {
  const h = renderToStaticMarkup(createElement(AgencyLocked));
  const t = text(h);
  it("plain headline, one paragraph of what it is, the real price and terms, ONE primary button to the plan", () => {
    expect(t).toContain("Your clients is part of the Agency plan");
    expect(t).toContain("keeps every client business in one place");
    expect(t).toContain(`$${getPlan("agency")!.priceCents / 100}`);
    expect(t).toContain("/month, renews monthly. Cancel anytime online.");
    expect(h.match(/spellbar__cta/g)).toHaveLength(1);
    expect(h).toContain('href="/ads/pricing#all-plans"');
    expect(t).toContain("See the Agency plan");
  });
  it("FAQ: at most 4 questions, cancel/refund first, no promised results", () => {
    const qs = agencyFaq().map((f) => f.q);
    expect(qs.length).toBeLessThanOrEqual(4);
    expect(qs[0]).toBe("Can I cancel? What about a refund?");
    expect(h.match(/<details/g)).toHaveLength(qs.length);
    expect(t).toContain("We can't promise a number of leads or sales.");
  });
  it("no jargon or banned words", () => {
    for (const re of BANNED) expect(t).not.toMatch(re);
  });
});

describe("Agency customers: header and board", () => {
  it("header has one primary action: add a client", () => {
    const h = renderToStaticMarkup(createElement(AgencyHeader));
    expect(text(h)).toContain("Your clients");
    expect(h).toContain('href="/ads/start"');
    expect(h.match(/spellbar__cta/g)).toHaveLength(1);
  });
  const rows: RowView[] = [];
  it("board, normal: credits left on the plan; board with the withdrawn week pass: never the banned word", () => {
    const normal = text(renderToStaticMarkup(createElement(AgencyBoard, { rows, due: [], credits: 120, dropCost: 30, unlimited: false, pooled30d: 40 })));
    expect(normal).toContain("120 credits left on your plan");
    expect(normal).toContain("a weekly batch costs about 30 credits per client");
    const pass = text(renderToStaticMarkup(createElement(AgencyBoard, { rows, due: [], credits: 120, dropCost: 30, unlimited: true, pooled30d: 40 })));
    expect(pass).toContain("Weekly batches use no credits right now");
    for (const s of [normal, pass]) expect(s).not.toMatch(/unlimited/i);
    expect(normal).toContain("Make this week's ads for 0 clients");
  });
});
