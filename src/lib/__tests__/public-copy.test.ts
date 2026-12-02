import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Customer-facing files fixed in the public-copy sweep: no unmeasured turnaround claims, no "unlimited",
// and nobody is promised the animated ad for free (it unlocks with the $9 pack).
const FILES = [
  "src/app/free-ads/page.tsx",
  "src/app/free-ads/[trade]/page.tsx",
  "src/app/free-ads/roofers/page.tsx",
  "src/app/free-ads/from/[code]/page.tsx",
  "src/app/black-friday/page.tsx",
  "src/app/ad-of-the-week/page.tsx",
  "src/app/partners/page.tsx",
  "src/app/partners/apply/page.tsx",
  "src/app/integrations/chatgpt/page.tsx",
  "src/app/integrations/jobber/page.tsx",
  "src/app/integrations/shopify/page.tsx",
  "src/app/examples/page.tsx",
  "src/app/tools/page.tsx",
  "src/app/tools/[slug]/page.tsx",
  "src/components/ad-examples/parts.tsx",
  "src/components/blog/post-parts.tsx",
  "src/components/studio/studio-hero.tsx",
  "src/components/studio/studio-journey.tsx",
  "src/components/ads/launch-quarter-card.tsx",
];
const BANNED: Array<[string, RegExp]> = [
  ["in minutes", /\bin minutes\b/i],
  ["N minutes claim", /\b(?:about|under|in)\s+\d+\s+minutes?\b/i],
  ["unlimited", /unlimited/i],
  ["free animated ad", /plus (?:1|an) animated (?:ad|one)(?:, free)?[^.]*\bfree\b|free animated (?:video )?ad/i],
  ["one-click cancel", /cancel anytime in one click/i],
];

describe("public copy rules", () => {
  for (const file of FILES) {
    it(file, () => {
      const text = readFileSync(file, "utf8");
      for (const [name, re] of BANNED) expect(re.test(text), `${file}: ${name}`).toBe(false);
    });
  }
});
