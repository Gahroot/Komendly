// "Update from my website": what the area under the domain (and on each list row) says in every state. Server-rendered markup of the
// presentational part; the polling itself is the same SWR beat as the style previews and is covered by the route tests.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { REFRESH_CHECK_FAILED, REFRESH_GIVE_UP_MS, REFRESH_POLL_MS, REFRESH_PROMISE, REFRESH_SLOW, RefreshBrandStatus, formatReadDate, type RefreshUi } from "../refresh-brand-button";
import { BrandAvatar } from "../brand-avatar";

const READ = "2026-12-01T12:00:00.000Z";
const esc = (t: string) => t.replace(/'/g, "&#x27;"); // the markup escapes apostrophes
const PROMISE = esc(REFRESH_PROMISE);
const html = (ui: RefreshUi, o: { compact?: boolean; lastReadAt?: string | null } = {}) =>
  renderToStaticMarkup(createElement(RefreshBrandStatus, { domain: "brightsmile.com", lastReadAt: o.lastReadAt === undefined ? READ : o.lastReadAt, ui, compact: o.compact, onRefresh: () => undefined }));
const done = (changed: Array<[string, string]>, kept: Array<[string, string]> = []): RefreshUi => ({
  phase: "done",
  result: { ok: true, refreshId: "r1", changed: changed.map(([field, label]) => ({ field: field as never, label })), kept: kept.map(([field, label]) => ({ field: field as never, label })), unchanged: changed.length === 0, readAt: READ },
});

describe("idle", () => {
  it("full: one clear button, the last-updated date, and the promise about corrections, ads and credits", () => {
    const out = html({ phase: "idle" });
    expect(out).toContain("Update from my website");
    expect(out).toContain("Last updated Dec 1, 2026");
    expect(out).toContain(PROMISE);
    expect(REFRESH_PROMISE).toBe("Your own corrections are never overwritten. This doesn't make ads or use credits.");
    expect(out).not.toContain('disabled=""');
  });
  it("no date means no date text, never an invented one", () => {
    const out = html({ phase: "idle" }, { lastReadAt: null });
    expect(out).not.toContain("Last updated");
    expect(out).toContain("Update from my website");
    expect(html({ phase: "idle" }, { lastReadAt: "not a date" })).not.toContain("Last updated");
    expect(formatReadDate(undefined)).toBeNull();
  });
  it("on a list row: date plus a small update button named for the site, without repeating the long promise", () => {
    const out = html({ phase: "idle" }, { compact: true });
    expect(out).toContain("Last updated Dec 1, 2026");
    expect(out).toContain('aria-label="Update brightsmile.com from my website"');
    expect(out).not.toContain(PROMISE);
  });
  it("on a list row with no date, the update button is still there", () => {
    const out = html({ phase: "idle" }, { compact: true, lastReadAt: null });
    expect(out).not.toContain("Last updated");
    expect(out).toContain("Update from my website");
  });
});

describe("reading", () => {
  it("names the site, disables the button, and is announced politely", () => {
    const out = html({ phase: "reading" });
    expect(out).toContain("Ozzy is reading brightsmile.com…");
    expect(out).toContain('disabled=""');
    expect(out).toContain('aria-live="polite"');
    expect(out).toContain('data-refresh="reading"');
    expect(out).not.toContain("Update from my website");
  });
  it("polls every 2.5 seconds and gives up after about three minutes", () => {
    expect(REFRESH_POLL_MS).toBe(2500);
    expect(REFRESH_GIVE_UP_MS).toBe(180_000);
  });
});

describe("done", () => {
  it("names every changed field and what was kept, and says nothing was spent", () => {
    const out = html(done([["logoKey", "logo"], ["colors", "2 new colours"], ["facts", "3 new facts"]], [["mainOffer", "offer"], ["audience", "audience"]]));
    expect(out).toContain("Updated: logo, 2 new colours, 3 new facts.");
    expect(out).toContain("Kept what you edited: offer, audience.");
    expect(out).toContain("Last updated Dec 1, 2026");
    expect(out).toContain(PROMISE);
  });
  it("nothing new on the site", () => {
    const out = html(done([]));
    expect(out).toContain("Nothing new on your site.");
    expect(out).not.toContain("Kept what you edited");
    expect(out).not.toContain("Updated:");
  });
  it("on a list row it still names the changes, in smaller type", () => {
    const out = html(done([["logoKey", "logo"]], [["voice", "voice"]]), { compact: true });
    expect(out).toContain("Updated: logo.");
    expect(out).toContain("Kept what you edited: voice.");
  });
});

describe("failed", () => {
  it("shows the plain reason and a Try again button", () => {
    const out = html({ phase: "failed", message: "We couldn't open brightsmile.com. Check that the address works for everyone, then try again. Your profile is as you left it." });
    expect(out).toContain("We couldn&#x27;t open brightsmile.com.");
    expect(out).toContain("Your profile is as you left it.");
    expect(out).toContain("Try again");
    expect(out).toContain('role="alert"');
  });
  it("without a reason it says we couldn't check, not a code", () => {
    expect(html({ phase: "failed" })).toContain(esc(REFRESH_CHECK_FAILED));
  });
  it("at the daily limit there is no button to press again", () => {
    const out = html({ phase: "failed", message: "You've updated this website a few times today already. Try again tomorrow.", retryable: false });
    expect(out).toContain("Try again tomorrow.");
    expect(out).not.toContain("<button");
  });
  it("after three minutes: a plain message and a way to check again, no failure wording", () => {
    const out = html({ phase: "slow" });
    expect(out).toContain(esc(REFRESH_SLOW));
    expect(out).toContain("Check again");
    expect(out).not.toContain('role="alert"');
  });
});

describe("copy rules", () => {
  it("no promised results, no 'unlimited', no one-click publishing talk, no prices, in any state", () => {
    const all = [html({ phase: "idle" }), html({ phase: "reading" }), html(done([["facts", "3 new facts"]], [["voice", "voice"]])), html({ phase: "failed" }), html({ phase: "slow" }), html({ phase: "idle" }, { compact: true })].join(" ");
    expect(all).not.toMatch(/unlimited|leads|sales|ROI|watermark|one-click|\$\d/i);
  });
});

describe("logo tile", () => {
  it("starts on a light tile (dark logos were nearly invisible on the dark one)", () => {
    const out = renderToStaticMarkup(createElement(BrandAvatar, { name: "Sweetgreen", logoUrl: "/api/ads/brands/b1/logo" }));
    expect(out).toContain('data-tile="light"');
    expect(out).toContain("bg-white");
    expect(out).not.toContain("bg-muted");
  });
  it("no logo: the first letter on the plain tile", () => {
    const out = renderToStaticMarkup(createElement(BrandAvatar, { name: "sweetgreen", logoUrl: null }));
    expect(out).toContain(">S<");
  });
});
