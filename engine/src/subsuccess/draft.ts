// Success-touch drafting: the facts a touch may use (built from measured account data only) + a Codex draft that goes
// through the ops agent's reply pipeline (copy lint + separate verifier pass + one rewrite). Never forked: we call
// checkedReply() from ../opsagent/reply.ts with productFacts() + customerFacts() + these facts.
import { z } from "zod";
import { OPS_AGENT_MODEL, type ReplyVerdict } from "../../../src/lib/ops/agent/contract";
import { customerFacts, productFacts, type CustomerState, type Fact } from "../../../src/lib/ops/agent/facts";
import type { BoostDecision } from "../../../src/lib/ads/subsuccess/boost";
import { nicheFacts, type Niche } from "../../../src/lib/ads/subsuccess/niche";
import type { TouchKind } from "../../../src/lib/ads/subsuccess/touches";
import { WRITING_RULES } from "../../../src/lib/writing-style";
import { checkedReply } from "../opsagent/reply";
import { structured } from "../providers/structured";
import type { AIProvider, UsageMeter } from "../providers/types";

const day = (d: Date) => d.toLocaleDateString("en-US", { day: "numeric", month: "short", timeZone: "UTC" });

export interface TouchContext {
  kind: TouchKind;
  appUrl: string;
  businessName: string | null;
  paidAt: Date | null;
  readySincePaid: number;
  keptSincePaid: number;
  topAds: { headline: string; runId: string; score: number | null }[];
  weekly: { runId: string; ready: number; promised: number } | null;
  /** This billing period so far. */
  month: { ads: number; packs: number; videos: number; weeklyDrops: number; bonuses: string[] } | null;
  renewal: { at: Date; priceUsd: number; planName: string } | null;
  lastActiveAt: Date | null;
  niche: Niche;
  /** A boost that is granted (live) right before this touch: announced as an ACTION. */
  boost: BoostDecision | null;
  /** Remakes queued for this customer (live): announced as an ACTION. */
  remaking: number;
}

const SUBJECTS: Record<TouchKind, (c: TouchContext) => string> = {
  start_here: () => "your 3 best ads to start with",
  weekly_ready: () => "this week's ads are ready",
  niche_help: (c) => (c.niche === "insurance_health" ? "keeping Medicare ads within Meta's rules" : "keeping your ads within Meta's rules"),
  renewal_recap: () => "what you got this month",
  quiet_checkin: () => "quick check-in",
};
const GOALS: Record<TouchKind, string> = {
  start_here: "Point them to the three ads to start with (the TOP ADS facts, with their links), say in one line how to post one, and ask which one they'll try first.",
  weekly_ready: "Tell them this week's Monday ads are ready, with the link, and ask if the topics fit what they want to promote.",
  niche_help: "Give one practical tip on wording that keeps their ads within Meta's personal-attributes rule (NICHE facts), with one safe example line, and ask if they'd like ads reworded that way.",
  renewal_recap: "Recap exactly what this month delivered (MONTH facts, numbers only), state the renewal date and price plainly, and ask what would make next month more useful.",
  quiet_checkin: "A short, friendly check-in: their ads are waiting (with the link), and ask if anything is in the way.",
};

export function touchSubject(c: TouchContext): string {
  return SUBJECTS[c.kind](c);
}

/** Account facts for a touch (ids prefixed sub.), plus ACTIONS (things done right before sending). */
export function touchFacts(c: TouchContext): { facts: Fact[]; actions: string[] } {
  const f: Fact[] = [];
  const add = (id: string, text: string) => f.push({ id, text });
  const link = (runId: string) => `${c.appUrl}/ads/runs/${runId}`;
  if (c.paidAt) add("sub.ready", `${c.readySincePaid} ads have been made ready in the account since the subscription started on ${day(c.paidAt)}; ${c.keptSincePaid} of them were downloaded since then.`);
  if (c.kind === "start_here" || c.kind === "quiet_checkin") {
    c.topAds.slice(0, 3).forEach((a, i) => add(`sub.top${i + 1}`, `Top ad ${i + 1}${a.score !== null ? ` (scored ${a.score}/100 on Komendly's own ad copy check, which is not a prediction of results)` : ""}: "${a.headline}", ${link(a.runId)}`));
  }
  if (c.weekly && (c.kind === "weekly_ready" || c.kind === "quiet_checkin")) add("sub.weekly", `This week's Monday ads: ${c.weekly.ready} of ${c.weekly.promised} ready, ${link(c.weekly.runId)}.`);
  if (c.month && c.kind === "renewal_recap") {
    const parts = [`${c.month.ads} ads made ready in total across ${c.month.packs} pack(s)`, c.month.weeklyDrops ? `${c.month.weeklyDrops} of those packs were Monday weekly drops` : "", c.month.videos ? `${c.month.videos} video(s) delivered` : "", c.month.bonuses.length ? `bonuses ready: ${c.month.bonuses.join(", ")}` : ""].filter(Boolean);
    add("sub.month", `This billing month so far: ${parts.join("; ")}.`);
  }
  if (c.renewal && c.kind === "renewal_recap") add("sub.renewal", `The ${c.renewal.planName} plan renews on ${day(c.renewal.at)} at $${c.renewal.priceUsd}/month. They can cancel any time under Billing.`);
  if (c.lastActiveAt && c.kind === "quiet_checkin") add("sub.last_active", `Last activity in the account: ${day(c.lastActiveAt)}.`);
  if (c.kind === "niche_help") for (const n of nicheFacts(c.niche)) add(n.id, n.text);
  add("sub.app", `The account is at ${c.appUrl}/ads/app.`);
  const actions: string[] = [];
  if (c.boost) actions.push(`Added a bonus boost of +${c.boost.credits} credits to the account (${c.boost.pct}% of the plan's monthly credits), as a thank-you. Unused boost credits expire on ${day(c.boost.expiresAt)}. It shows under Billing.`);
  if (c.remaking > 0) actions.push(`${c.remaking} ad(s) that did not pass Komendly's quality check are being made again at no cost.`);
  return { facts: f, actions };
}

const DraftSchema = z.object({ body: z.string().max(1500) });

export interface TouchDraft { subject: string; body: string; ok: boolean; verdicts: ReplyVerdict[]; problems: string[] }

export async function draftTouch(provider: AIProvider, c: TouchContext, customer: CustomerState | null, usage: UsageMeter[]): Promise<TouchDraft> {
  const { facts: own, actions } = touchFacts(c);
  const facts = [...productFacts(), ...customerFacts(customer), ...own];
  const factPack = facts.map((x) => `[${x.id}] ${x.text}`).join("\n");
  const r = await structured(provider, DraftSchema, {
    model: OPS_AGENT_MODEL, reasoning: "medium",
    system: [
      "You write one short email from Komendly's support team (Ozzy) to a paying subscriber. It is openly from Komendly.",
      "One useful thing only. Use ONLY what the FACTS and ACTIONS say; add no other claim. Under 110 words. Plain words, short sentences.",
      "Never promise leads, sales, customers or results. Never say Komendly publishes or runs ads on Meta for this plan; the customer posts the ads.",
      "If an ACTION mentions a bonus boost, mention it in one sentence with its expiry date. End with exactly one simple question. No signature, no unsubscribe line.",
      WRITING_RULES,
    ].join("\n"),
    prompt: `GOAL: ${GOALS[c.kind]}\nBUSINESS: ${c.businessName ?? "(unknown)"}\n\nFACTS:\n${factPack}\n\nACTIONS (done right before sending):\n${actions.join("\n") || "(none)"}\n\nWrite the body, starting with "Hi <first name or there>,".`,
  }, usage);
  const out = await checkedReply(provider, r.body, facts, actions, usage);
  return { subject: touchSubject(c), body: out.text, ok: out.ok, verdicts: out.verdicts, problems: out.problems };
}
