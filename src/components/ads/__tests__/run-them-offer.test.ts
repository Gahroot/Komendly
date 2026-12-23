import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
vi.mock("@/app/ads/billing/_components/billing-action-button", () => ({ BillingActionButton: ({ label, body }: { label: string; body: unknown }) => createElement("button", { "data-body": JSON.stringify(body) }, label) }));
import { RunThemCard } from "../run-them-offer";

const html = (offerOpen: boolean) => renderToStaticMarkup(createElement(RunThemCard, { runId: "r1", offerOpen, remainingMs: 3_600_000 })).replaceAll("&quot;", '"').replaceAll("&#x27;", "'");
describe("Want Ozzy to run them for you?", () => {
  it("offers the $97 first month while it is open, says the price after it, and comes back to this pack", () => {
    const h = html(true);
    expect(h).toContain("Want Ozzy to run them for you?");
    expect(h).toContain("Yes, run my ads for $97");
    expect(h).toContain("then $197/month");
    expect(h).toContain('"kind":"offer"');
    expect(h).toContain('"returnRunId":"r1"');
  });
  it("never shows a first-month price the checkout would not give", () => {
    const h = html(false);
    expect(h).not.toContain("$97");
    expect(h).toContain("$197/month");
    expect(h).toContain('"kind":"plan"');
  });
  it("says who pays for ad spend and promises no results", () => {
    expect(html(true)).toContain("You pay Facebook and Google directly");
    expect(html(true)).toContain("until you say OK");
    expect(html(true)).not.toMatch(/more (sales|leads|customers)|guaranteed/i);
  });
});
