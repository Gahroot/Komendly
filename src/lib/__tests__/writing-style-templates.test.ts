// Advisory report, never fails: runs styleProblems (Hormozi writing rules) over fixed hand-written templates so the owner
// can decide what to rewrite. Run: npx vitest run src/lib/__tests__/writing-style-templates.test.ts
import { describe, expect, it } from "vitest";
import { cyberWeekEmail } from "../ads/lifecycle/cyber-week";
import { UNLOCK_KINDS, unlockEmail } from "../ads/lifecycle/unlock-emails";
import { SEED_COPY } from "../ads/outbound/copy";
import { styleProblems } from "../writing-style";

const url = "https://www.komendly.com/x";
const items: { name: string; text: string }[] = [
  ...UNLOCK_KINDS.flatMap((kind) => [true, false].map((open) => {
    const e = unlockEmail({ kind, firstName: "Sam", brandName: "Acme Plumbing", packUrl: url, offerUrl: url, pricingUrl: url, unsubscribeUrl: url, autopilotOpen: open, diyFirstMonthOpen: open });
    return { name: `unlock-emails ${kind}${open ? "" : " (offer closed)"}`, text: `${e.subject}\n${e.text}` };
  })),
  ...(["ready", "start"] as const).map((variant) => {
    const e = cyberWeekEmail({ firstName: "Sam", brandName: "Acme Plumbing", variant, url, unsubscribeUrl: url });
    return { name: `cyber-week ${variant}`, text: `${e.subject}\n${e.text}` };
  }),
  ...SEED_COPY.filter((s) => !s.retired).map((s) => ({ name: `kly cold ${s.dimension} ${s.key}`, text: s.template })),
];

describe("fixed templates vs writing rules (advisory)", () => {
  it("prints findings", () => {
    const lines: string[] = [];
    for (const i of items) {
      const p = styleProblems(i.text);
      if (p.length) lines.push(`${i.name}:`, ...p.map((x) => `  - [${x.rule}] ${x.match} :: ${x.message}`));
    }
    console.log(`\nWRITING STYLE FINDINGS (${items.length} templates checked)\n${lines.join("\n") || "none"}\n`);
    expect(items.length).toBeGreaterThan(0);
  });
});
