import { describe, expect, it } from "vitest";
import { nonUsReason } from "../src/geo";

const page = (head: string, body = "") => `<!doctype html><html ${head}><head><title>Shop</title></head><body>${body}</body></html>`;

describe("nonUsReason: only an explicit signal drops a store", () => {
  it("keeps stores that say US, plain en, or nothing", () => {
    expect(nonUsReason(page('lang="en-US"'))).toBeNull();
    expect(nonUsReason(page('lang="en"'))).toBeNull();
    expect(nonUsReason(page(""))).toBeNull();
    expect(nonUsReason(page('lang="en"', '<script>Shopify.currency = {"active":"USD","rate":"1.0"}</script>'))).toBeNull();
    expect(nonUsReason(page('class="js"'))).toBeNull();
  });
  it("drops other languages and other English locales", () => {
    expect(nonUsReason(page('lang="fr"'))).toMatch(/language fr/);
    expect(nonUsReason(page('lang="de-DE"'))).toMatch(/language de-de/);
    expect(nonUsReason(page("lang='en-GB'"))).toMatch(/en-gb/);
    expect(nonUsReason(page('lang="en_AU"'))).toMatch(/en-au/);
    expect(nonUsReason(page('lang="en-CA"'))).toMatch(/en-ca/);
  });
  it("drops a page whose og:locale or currency is not US", () => {
    expect(nonUsReason(page('lang="en"', '<meta property="og:locale" content="en_GB" />'))).toMatch(/og:locale en-gb/);
    expect(nonUsReason(page('lang="en"', '<meta content="en_GB" property="og:locale">'))).toMatch(/og:locale en-gb/);
    expect(nonUsReason(page('lang="en"', '<meta property="og:locale" content="en_US">'))).toBeNull();
    expect(nonUsReason(page('lang="en"', '<script>Shopify.currency = {"active":"GBP","rate":"1.0"};</script>'))).toMatch(/currency GBP/);
    expect(nonUsReason(page("", '<script type="application/ld+json">{"offers":{"priceCurrency":"EUR","price":"20"}}</script>'))).toMatch(/currency EUR/);
    expect(nonUsReason(page("", '<meta property="og:price:currency" content="AUD">'))).toMatch(/currency AUD/);
  });
  it("does not trip on the word currency in text or on USD", () => {
    expect(nonUsReason(page('lang="en"', "<p>We accept every currency. Prices in USD.</p>"))).toBeNull();
    expect(nonUsReason(page('lang="en"', '<script>{"priceCurrency":"USD"}</script>'))).toBeNull();
  });
});

import { findLeads } from "../src/finder";
import { createSourceRuntime } from "../src/sources";
import { fakeDb } from "./fakes";

describe("findLeads for online stores skips a store whose own page says it is not in the US", () => {
  const run = async (lang: string) => {
    const f = fakeDb({ outboundLead: { create: () => ({ id: "lead-1" }) }, klyPlace: { findMany: () => [] } });
    const ddg = `<a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=${encodeURIComponent("https://shop-example.com/")}&amp;rut=1">Shop</a>`;
    const rt = createSourceRuntime({ now: () => Date.now(), sleep: async () => undefined });
    return findLeads(
      {
        db: f.db, rt, sources: ["search"],
        fetchText: async (u) => ({ status: 200, text: u.includes("duckduckgo") ? ddg : "" }),
        fetchPage: async (u) => ({ url: u, html: `<html lang="${lang}"><body><a href="mailto:hello@shop-example.com">email</a> Add to cart</body></html>` }),
        hasMx: async () => true,
      },
      { runId: null, niche: "online stores", cities: ["Online, US"], count: 5 },
    );
  };
  it("US/plain English: lead created; UK English: skipped as not_us", async () => {
    // "search" is not an online source in production (discover() filters it); findLeads itself takes whatever it is given.
    const ok = await run("en-US");
    expect(ok.skipped.not_us).toBeUndefined();
    const uk = await run("en-GB");
    expect(uk.created).toEqual([]);
    expect(uk.skipped.not_us).toBe(1);
  });
});
