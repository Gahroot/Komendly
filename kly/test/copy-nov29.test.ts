import { describe, expect, it } from "vitest";
import { buildOutboundEmail, bodyWordCount, checkOutboundEmail, hasBannedClaim, type OutboundCopyContext } from "../../src/lib/ads/outbound/copy";
import { sentences, styleProblems } from "../../src/lib/writing-style";
import { checkArmContent, NOV29_COPY, RETIRED_SEED_KEYS, rewriteRetirements, seedArms } from "../src/arms";

const POSTAL = "2211 Cole St, Birmingham, MI 48009";
const UNSUB = "https://www.komendly.com/u/unsub123";
const ctx = (body: string, extra: Partial<OutboundCopyContext> = {}): OutboundCopyContext => ({
  step: 1, businessName: "Acme Plumbing LLC", city: "Tulsa", niche: "plumbers", senderName: "Nolan", headline: null,
  claimUrl: "https://www.komendly.com/g/gift123", unsubscribeUrl: UNSUB, postalAddress: POSTAL, variant: { body, subject: NOV29_COPY.find((c) => c.dimension === "subject")?.template }, ...extra,
});
const bodies = NOV29_COPY.filter((c) => c.dimension === "body");
const aboveFooter = (text: string) => text.split("\n--\n")[0] ?? text;
// Hard rules: no invented proof or promised outcomes, no auto-publish claim, no "one-click", no calls/texts, no guarantee.
const FORBIDDEN = /one[- ]click|automatic|auto-?post|auto-?publish|guarantee|results?\b|\bleads?\b|\bsales\b|\broi\b|revenue|customers? of ours|we work with|\bcall\b|\bcalls\b|\btext\b|\btexts\b|\bsms\b|phone/i;

describe("Nov 29 cold email rewrite", () => {
  it("ships 3 local bodies + 1 subject that pass the arm rules, next to the q-* control arms", () => {
    expect(bodies).toHaveLength(3);
    const keys = seedArms().map((a) => `${a.dimension}:${a.key}`);
    for (const c of NOV29_COPY) {
      expect(keys).toContain(`${c.dimension}:${c.key}`);
      expect(RETIRED_SEED_KEYS.has(`${c.dimension}:${c.key}`)).toBe(false);
      expect(checkArmContent(c.dimension, { template: c.template, timing: c.timing }), c.key).toBeNull();
    }
    for (const k of ["body:q-who-does-ads", "body:q-more-jobs", "body:q-useful-or-not"]) expect(keys).toContain(k);
    const arms = [...["q-who-does-ads", "q-more-jobs"].map((key) => ({ id: key, dimension: "body", key, status: "active", content: { template: "x" }, origin: "seed", createdAt: new Date("2026-11-27T21:41:08Z") })),
      ...bodies.map((c) => ({ id: c.key, dimension: "body", key: c.key, status: "active", content: { template: c.template }, origin: "seed", createdAt: new Date("2026-11-30T00:00:00Z") }))];
    expect(rewriteRetirements(arms)).toEqual([]);
  });

  for (const c of bodies) {
    describe(c.key, () => {
      const mail = buildOutboundEmail(ctx(c.template));
      it("renders for a Tulsa plumber, opens with the trade and city, passes the send gate, under 90 words", () => {
        expect(checkOutboundEmail(mail, ctx(c.template))).toBeNull();
        expect(mail.text).not.toContain("{");
        expect(aboveFooter(mail.text).split("\n")[0]).toMatch(/Tulsa/);
        expect(mail.text).toContain("Acme Plumbing");
        expect(bodyWordCount(mail.text)).toBeLessThan(90);
        expect(mail.text).toContain("Nolan");
        expect(mail.text).toContain("Komendly");
        expect(mail.subject).toBe("for plumbers in Tulsa");
      });
      it("keeps the footer: postal address and opt-out exactly as the current emails", () => {
        expect(mail.text).toContain(`\n--\nKomendly, ${POSTAL}\nNot for you? Reply "stop" or unsubscribe: ${UNSUB}`);
      });
      it("still fits the send gate with a seasonal opener in front", () => {
        const withHook = ctx(c.template, { seasonalHook: "Furnace tune-ups and no-heat calls peak when winter hits." });
        expect(checkOutboundEmail(buildOutboundEmail(withHook), withHook)).toBeNull();
      });
      it("has no style problems, banned claims or forbidden phrases", () => {
        expect(styleProblems(aboveFooter(mail.text))).toEqual([]);
        expect(hasBannedClaim(c.template.replace(/\{\w+\}/g, "X"))).toBe(false);
        expect(aboveFooter(mail.text)).not.toMatch(FORBIDDEN);
        expect(mail.subject).not.toMatch(FORBIDDEN);
        expect(c.template).not.toMatch(/\$/);
      });
      it("keeps sentences short (at most one comma) and makes one ask", () => {
        const body = aboveFooter(mail.text).replace(/\n\u2014 [^\n]+\s*$/, "");
        for (const s of sentences(body)) expect((s.match(/,/g) ?? []).length, s).toBeLessThanOrEqual(1);
        expect(body.match(/\breply\b/gi)).toHaveLength(1);
      });
    });
  }
});
