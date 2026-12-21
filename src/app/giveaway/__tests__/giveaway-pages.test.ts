// /giveaway and /giveaway/rules: every required item is in the Official Rules, and the page copy keeps Nolan's rules.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { giveawayRules, META_RELEASE, RULES_HEADLINE, RULES_TITLE } from "@/lib/ads/giveaway-rules";

const rules = [RULES_TITLE, RULES_HEADLINE, ...giveawayRules().flatMap((s) => [s.title, ...s.paragraphs])].join("\n");
const rulesSrc = readFileSync(join(__dirname, "..", "rules", "page.tsx"), "utf8");
const rulesData = readFileSync(join(__dirname, "..", "..", "..", "lib", "ads", "giveaway-rules.ts"), "utf8");
const pageSrc = readFileSync(join(__dirname, "..", "page.tsx"), "utf8");
const entrySrc = readFileSync(join(__dirname, "..", "..", "..", "components", "giveaway", "giveaway-entry.tsx"), "utf8");

describe("/giveaway/rules: Official Rules", () => {
  const required: Array<[string, RegExp]> = [
    ["sponsor", /Grout Global LLC, operator of Komendly, 2211 Cole St, Birmingham, MI 48009/],
    ["no purchase necessary", /NO PURCHASE NECESSARY/],
    ["purchase doesn't improve odds", /DOES NOT IMPROVE YOUR CHANCES OF WINNING/],
    ["void where prohibited", /VOID WHERE PROHIBITED/i],
    ["eligibility: 50 states + DC", /legal residents of the 50 United States and the District of Columbia/],
    ["eligibility: 18+", /18 or older/],
    ["eligibility: sells online", /own or run a business that sells online/],
    ["employees/contractors/families excluded", /Employees and contractors of Sponsor, and their immediate families/],
    ["entry period start", /starts Monday, December 21, 2026/],
    ["entry period end", /ends Thursday, December 31, 2026 at 11:59 pm ET/],
    ["how to enter", /go to komendly\.com\/giveaway, give your store link and your answer to "What do you most want to sell more of\?"/],
    ["one entry limit", /one entry per person and one entry per business/],
    ["automated/bulk/duplicate/fraud void", /automated, scripted, bulk or macro methods, duplicate entries.*fraudulent entries are void/],
    ["prize", /One \(1\) prize: 12 months of the Ozzy Ad Department plan/],
    ["ARV", /Approximate retail value \(ARV\): \$2,364 \(12 x \$197 per month\)/],
    ["ad spend not included", /Not included: advertising spend\. The winner pays Meta/],
    ["no cash / not transferable", /No cash alternative\. The prize is not transferable/],
    ["substitution", /may substitute a prize of equal or greater value/],
    ["odds", /odds of winning depend on the number of eligible entries/],
    ["random drawing on the date", /random drawing from all eligible entries on Saturday, January 2, 2027 at 12:00 pm ET/],
    ["notified by email, 5 days, alternate", /notified by email.*has 5 days from that email to reply and accept.*alternate winner is drawn/],
    ["declaration + W-9", /declaration of eligibility.*IRS Form W-9/],
    ["1099", /\$600 or more, Sponsor will issue an IRS Form 1099/],
    ["taxes", /taxes on the prize are the winner's responsibility/],
    ["runner-up offer + deadline", /Every eligible entrant who does not win can start the Ozzy Ad Department plan for \$97 for the first month, then \$197 per month.*until Saturday, January 9, 2027 at 11:59 pm ET/],
    ["publicity only with consent", /only use the winner's name.*with the winner's consent/],
    ["privacy", /komendly\.com\/privacy/],
    ["limitation of liability", /Limitation of liability/],
    ["Michigan law", /governed by the laws of the State of Michigan/],
    ["winner's name request", /To ask for the winner's name, email/],
    ["Meta release", /This promotion is in no way sponsored, endorsed, administered by, or associated with Meta, Facebook or Instagram\. Entrants release Meta from any liability\./],
  ];
  for (const [what, re] of required) it(`includes: ${what}`, () => expect(rules).toMatch(re));

  it("links the Privacy Policy and keeps the lawyer note in the source only", () => {
    expect(rulesSrc).toContain('href="/privacy"');
    expect(rulesSrc.split("\n")[0]).toMatch(/TEMPLATE RULES, NOT LEGAL ADVICE: a lawyer should review/);
    expect(rulesData.split("\n")[0]).toMatch(/TEMPLATE RULES, NOT LEGAL ADVICE/);
    expect(rules).not.toMatch(/legal advice|lawyer/i);
    expect(META_RELEASE).toContain("Meta");
  });
  it("one prize only, under the $5,000 line", () => {
    expect(rules).toMatch(/Total ARV of all prizes: \$2,364/);
    expect(rules).not.toMatch(/second prize|runner-up prize/i);
  });
});

describe("/giveaway page", () => {
  it("says what the brief asks for", () => {
    for (const s of ["Ad spend not included", "No purchase necessary", "/giveaway/rules", "SPONSOR.name", "GiveawayCountdown", "GiveawayEntry", "Get your ${ENTRANT_FREE_ADS} free ads now", "Winner drawn ${shortDay(DRAW_AT)}", "first month"]) expect(pageSrc).toContain(s);
    for (const s of ["Entries closed, winner drawn", "Winner notified", "ENTRY_QUESTION", "ENTRY_CONSENT_PARTS", "You&apos;re entered. Winner drawn"]) expect(entrySrc).toContain(s);
  });
  it("keeps the honesty and naming rules", () => {
    for (const src of [pageSrc, entrySrc, rules]) {
      expect(src).not.toMatch(/unlimited|one[- ]click|guaranteed|selected|exclusive|captain|\| Komendly/i);
      expect(src).not.toMatch(/more (leads|sales)|\bROI\b/i);
    }
  });
});
