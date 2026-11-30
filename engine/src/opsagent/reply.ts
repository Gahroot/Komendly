// Customer reply pipeline: grounded draft -> code lint -> SEPARATE verifier call (fresh context) that lists every
// factual claim/promise and checks it against the facts pack -> one rewrite if anything fails -> else escalate.
// The verifier's verdicts are cross-checked in code (cited fact ids must exist in the pack).
import { z } from "zod";
import { OPS_AGENT_MODEL, type ReplyVerdict } from "../../../src/lib/ops/agent/contract";
import { lintCustomerReply, lintText } from "../../../src/lib/ops/agent/copy-lint";
import { factIds, factsText, type Fact } from "../../../src/lib/ops/agent/facts";
import { WRITING_RULES } from "../../../src/lib/writing-style";
import { structured } from "../providers/structured";
import type { AIProvider, UsageMeter } from "../providers/types";

export const SIGNATURE = "Ozzy\nKomendly support";
export const withSignature = (body: string): string => `${body.trim().replace(/\n*(—|--)?\s*(ozzy|the komendly team|komendly support)[\s\S]{0,40}$/i, "").trim()}\n\n${SIGNATURE}`;
/** "Let me check" style replies must come with an escalation (code-enforced). */
export const CHECK_RE = /\b(let me check|i'?ll check|i will check|checking (on|with)|i'?ll find out|i'?ll get back to you|someone will get back)\b/i;

const VerifySchema = z.object({
  claims: z.array(z.object({
    claim: z.string().max(400),
    supportedBy: z.array(z.string().max(80)).max(6),
    verdict: z.enum(["supported", "unsupported"]),
    why: z.string().max(300).optional(),
  })).max(30),
});

const VERIFY_SYSTEM = [
  "You are a strict fact checker for customer-support emails from Komendly. You did NOT write the email.",
  "List EVERY factual claim and EVERY promise or commitment in the email: what the product does, what a plan or offer includes, prices, credits, refunds, timelines, what we did or will do for this customer, what the customer's account shows.",
  "For each, give the ids of the FACTS lines that support it (exact ids in square brackets, without brackets). A claim is supported only if the facts state it; plausible is not enough.",
  "Actions we say we already took are supported only by an ACTIONS line. Greetings, apologies, thanks and questions to the customer are not claims.",
  "A promise to check and come back is supported by the fact [support.how]. Mark anything else that the facts do not state as unsupported, and say why.",
].join("\n");

export async function verifyReply(provider: AIProvider, text: string, facts: readonly Fact[], actions: string[], usage: UsageMeter[]): Promise<ReplyVerdict["claims"]> {
  const ids = factIds(facts);
  const actionFacts = actions.map((a, i) => ({ id: `action${i + 1}`, text: a }));
  const r = await structured(provider, VerifySchema, {
    model: OPS_AGENT_MODEL, reasoning: "medium",
    system: VERIFY_SYSTEM,
    prompt: `FACTS:\n${factsText(facts)}\n\nACTIONS (done for this customer in this conversation):\n${actionFacts.length ? factsText(actionFacts) : "(none)"}\n\nEMAIL:\n"""\n${text}\n"""`,
  }, usage);
  // Code cross-check: a "supported" claim must cite at least one real fact/action id.
  for (const a of actionFacts) ids.add(a.id);
  return r.claims.map((c) => {
    const real = c.supportedBy.map((x) => x.replace(/^\[|\]$/g, "")).filter((x) => ids.has(x));
    if (c.verdict === "supported" && real.length === 0) return { ...c, supportedBy: c.supportedBy, verdict: "unsupported" as const, why: `cites no real fact id (${c.supportedBy.join(", ") || "none"})` };
    return { ...c, supportedBy: real.length ? real : c.supportedBy };
  });
}

const RewriteSchema = z.object({ body: z.string().max(2000) });

export interface ReplyOutcome { ok: boolean; text: string; verdicts: ReplyVerdict[]; problems: string[] }

/** Runs lint + verifier on a draft body; rewrites once; returns the final text and every verdict. */
export async function checkedReply(provider: AIProvider, body: string, facts: readonly Fact[], actions: string[], usage: UsageMeter[]): Promise<ReplyOutcome> {
  const verdicts: ReplyVerdict[] = [];
  let text = withSignature(body);
  const factPack = factsText(facts);
  for (let attempt = 1; attempt <= 2; attempt++) {
    const lint = lintText(lintCustomerReply(text, { facts: `${factPack}\n${actions.join("\n")}` }));
    const claims = await verifyReply(provider, text, facts, actions, usage);
    const bad = claims.filter((c) => c.verdict === "unsupported");
    const ok = lint.length === 0 && bad.length === 0;
    verdicts.push({ attempt, lint, claims, ok });
    if (ok) return { ok: true, text, verdicts, problems: [] };
    if (attempt === 2) return { ok: false, text, verdicts, problems: [...lint, ...bad.map((c) => `unsupported: ${c.claim}${c.why ? ` (${c.why})` : ""}`)] };
    const problems = [...lint.map((l) => `copy rule broken: ${l}`), ...bad.map((c) => `unsupported claim: "${c.claim}"${c.why ? ` (${c.why})` : ""}`)];
    const r = await structured(provider, RewriteSchema, {
      model: OPS_AGENT_MODEL, reasoning: "medium",
      system: `You fix a Komendly support email so every sentence is backed by the FACTS. Remove or correct each problem listed. If we are not sure we can do something, write that we will check and come back, and promise nothing else. Never add new claims. Plain words. Return only the email body (greeting to last sentence), no signature.\n\n${WRITING_RULES}`,
      prompt: `FACTS:\n${factPack}\n\nACTIONS done:\n${actions.join("\n") || "(none)"}\n\nPROBLEMS:\n${problems.map((p) => `- ${p}`).join("\n")}\n\nEMAIL:\n"""\n${text}\n"""`,
    }, usage);
    text = withSignature(r.body);
  }
  return { ok: false, text, verdicts, problems: ["unreachable"] };
}
