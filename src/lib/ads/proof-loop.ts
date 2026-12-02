// The "How did your ads do?" loop, web side, pure (no prisma): the four answers, the thank-you, what a customer may send,
// and the rules for what may go on our own pages. Owner OK 2 Dec 2026.
// Principles (do not weaken): the thank-you is the same whatever the customer says; only our OWN pages show anything
// (never Google/Trustpilot: they ban selective asking); every shown quote says it is one person's words, that results
// vary, and that they got a thank-you; nothing is edited (shown word for word); nothing is shown without a ticked consent.

export const PROOF_ANSWERS = [
  { key: "results", label: "Yes, I've had calls or leads" },
  { key: "early", label: "I posted them. It's too early to tell" },
  { key: "not_posted", label: "I haven't posted them yet" },
  { key: "not_right", label: "They weren't right for my business" },
] as const;
export type ProofAnswer = (typeof PROOF_ANSWERS)[number]["key"];
export function proofAnswer(key: unknown): ProofAnswer | null {
  return PROOF_ANSWERS.find((a) => a.key === key)?.key ?? null;
}
/** The answers that open a form: the story (results) and the private feedback (not_right). The rest only get a thank-you. */
export function opensForm(a: ProofAnswer): boolean {
  return a === "results" || a === "not_right";
}

/**
 * Where the "I haven't posted them yet" / "too early" screens send the person. `runId` = their newest finished pack (null = none).
 * not_posted: the posting guide, open, on that pack. early: the pack itself, no guide. No pack: nothing extra (Back to my ads).
 */
export function shareNext(answer: ProofAnswer, runId: string | null): { href: string; label: string } | null {
  if (!runId) return null;
  if (answer === "not_posted") return { href: `/ads/runs/${runId}#launch-guide`, label: "Show me how" };
  if (answer === "early") return { href: `/ads/runs/${runId}`, label: "See my newest ads" };
  return null;
}

/** The check-in link's signed token is kept in this HttpOnly cookie after the tap (never in a page address Meta/GA could read). */
export const PROOF_COOKIE = "kmd_proof";
export const PROOF_COOKIE_SECONDS = 7 * 24 * 3600;

/** The thank-you for completing the form: credits for anyone, plus a 30-day editor pass for a video. Same whatever they say. */
export const PROOF_REWARD = { credits: 20, editorPassForVideo: true } as const;
/** Ledger note on the credits row (the billing page shows it in plain words). */
export const PROOF_REWARD_NOTE = "Thank-you for your feedback";
export const proofRewardRef = (workspaceId: string) => `proof_reward:${workspaceId}`;
export const proofPassRef = (workspaceId: string) => `proof_pass:${workspaceId}`;

export const PROOF_REWARD_LINE = `You get ${PROOF_REWARD.credits} free credits for sending this, whatever you say, good or bad. Send a video and you also get a free 30-day editor pass.`;
/** The same thank-you for the private-feedback form (it has no video button, so no editor pass is mentioned). */
export const PROOF_REWARD_LINE_FEEDBACK = `You get ${PROOF_REWARD.credits} free credits for sending this, whatever you say, good or bad.`;
/** Shown on every published customer quote. */
export const PROOF_PUBLIC_NOTE = `One customer's own words, shared in exchange for ${PROOF_REWARD.credits} free credits. Results vary: we can't promise the same.`;

export const PROOF_VIDEO = { maxBytes: 80 * 1024 * 1024, types: ["video/mp4", "video/quicktime", "video/webm"] as readonly string[] } as const;
export function videoExtension(type: string): string {
  return type === "video/quicktime" ? "mov" : type === "video/webm" ? "webm" : "mp4";
}
export const PROOF_LIMITS = { storyMin: 30, storyMax: 600, feedbackMin: 10, feedbackMax: 1000, short: 120 } as const;

export interface ProofInput {
  answer: "results" | "not_right";
  business: string;
  made: string;
  /** results: what happened (the quote). not_right: what wasn't right. */
  happened: string;
  displayName: string;
  consent: boolean;
  videoKey: string | null;
}

/** Why a form can't be sent yet (plain words), or null. Used on the page and again on the server. */
export function proofInputProblem(i: Pick<ProofInput, "answer" | "happened" | "displayName" | "consent" | "videoKey">): string | null {
  const t = i.happened.trim();
  if (i.answer === "results") {
    if (t.length < PROOF_LIMITS.storyMin) return `Tell me a bit more about what happened (at least ${PROOF_LIMITS.storyMin} letters).`;
    if (t.length > PROOF_LIMITS.storyMax) return `That's a bit long. Please keep it under ${PROOF_LIMITS.storyMax} letters.`;
    if (i.consent && !i.displayName.trim()) return "How should we show your name?";
  } else {
    if (t.length < PROOF_LIMITS.feedbackMin) return "Tell me a little about what wasn't right.";
    if (t.length > PROOF_LIMITS.feedbackMax) return `That's a bit long. Please keep it under ${PROOF_LIMITS.feedbackMax} letters.`;
  }
  return null;
}

// What we never publish by ourselves (a person looks first). Deterministic, cheap, runs before any AI.
const URL_RE = /https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|co|us)\b/i;
const EMAIL_RE = /\S+@\S+\.\S+/;
const PHONE_RE = /(\+?\d[\d\s().-]{8,}\d)/;
const PROMISE_RE = /\bunlimited\b|\bguarantee[sd]?\b|\bpassive income\b|\bget rich\b|\bROI\b|one[- ]click|free month|autopilot|website2ads/i;
const ROUGH_RE = /\b(scam|waste|terrible|awful|useless|garbage|rip[- ]?off|refund|didn'?t work|did not work|doesn'?t work|never got|no (calls|leads|sales)|not (worth|good|great|happy))\b/i;
const RUDE_RE = /\b(fuck|shit|bitch|asshole|bastard|damn)\w*/i;

/** Why this story can't go live without a person looking (null = nothing found). */
export function storyNeedsPerson(text: string): string | null {
  const t = text.trim();
  if (t.length < PROOF_LIMITS.storyMin || t.length > PROOF_LIMITS.storyMax) return "length";
  if (EMAIL_RE.test(t)) return "has an email address";
  if (URL_RE.test(t)) return "has a web address";
  if (PHONE_RE.test(t)) return "has a phone number";
  if (PROMISE_RE.test(t)) return "makes a promise about us";
  if (ROUGH_RE.test(t)) return "sounds unhappy";
  if (RUDE_RE.test(t)) return "rude words";
  return null;
}

/**
 * Can this go live without the founder's OK? Only a written story from someone who tapped "I've had calls or leads",
 * ticked the consent, sent no video, and passed the checks above AND the AI check below. Everything else waits for a tap.
 */
export function wantsAutoCheck(s: { answer: string; consent: boolean; videoKey: string | null; happened: string }): boolean {
  return s.answer === "results" && s.consent && !s.videoKey && storyNeedsPerson(s.happened) === null;
}

export const PROOF_CHECK_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["positive", "firstPerson", "promisesResults"],
  properties: { positive: { type: "boolean" }, firstPerson: { type: "boolean" }, promisesResults: { type: "boolean" } },
} as const;
export const PROOF_CHECK_SYSTEM =
  "You screen short customer comments about Komendly, a tool that makes Facebook and Instagram ads from a website. Answer only with JSON. " +
  "positive: the person describes a good experience. firstPerson: it is a real first-person account of their own experience (not spam, a question, gibberish or marketing copy). " +
  "promisesResults: the comment states that Komendly guarantees, promises or will always deliver sales, leads or income. A person describing their own result is NOT a promise.";
export function proofCheckPrompt(text: string): string {
  return `Comment (verbatim):\n"""${text.replace(/"""/g, '"')}"""`;
}
/** Approve only when all three hold. Anything odd (missing field, wrong type) = false. */
export function verdictApproves(json: unknown): boolean {
  if (!json || typeof json !== "object") return false;
  const v = json as Record<string, unknown>;
  return v.positive === true && v.firstPerson === true && v.promisesResults === false;
}

export type ProofDecision = "approved" | "rejected" | "pending";
export type ProofDecider = "auto" | "founder";

export interface ProofDigestInput {
  /** The first send date of the check-in (before it, the block just says when it starts). */
  startsAt: Date;
  now: Date;
  stats: { asked: number; answers: Record<ProofAnswer, number>; stories: number; privateFeedback: number; live: number; waiting: number };
  /** Stories waiting for the founder's tap, each with its signed approve / don't-publish link. */
  waiting: ReadonlyArray<{ displayName: string; business: string; quote: string; hasVideo: boolean; url: string }>;
}

/** The proof block of Monday's scoreboard email, as plain lines. */
export function proofDigestLines(i: ProofDigestInput): string[] {
  const s = i.stats;
  const day = i.startsAt.toLocaleDateString("en-US", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const lines = ["PROOF (the \"How did your ads do?\" loop)"];
  if (i.now < i.startsAt && s.asked === 0) lines.push(`- Starts ${day}. Nothing sent yet.`);
  else lines.push(`- Asked ${s.asked}. Answers: calls or leads ${s.answers.results}, too early ${s.answers.early}, not posted yet ${s.answers.not_posted}, not right ${s.answers.not_right}.`, `- Stories sent ${s.stories}, private feedback ${s.privateFeedback}. Live on the site: ${s.live}.`);
  if (i.waiting.length) {
    lines.push("", `WAITING FOR YOUR OK (${i.waiting.length}): tap, read it${i.waiting.some((w) => w.hasVideo) ? " (and watch the video)" : ""}, publish or not`);
    for (const w of i.waiting) lines.push(`- ${w.displayName}${w.business ? `, ${w.business}` : ""}${w.hasVideo ? " [video]" : ""}: "${w.quote.length > 120 ? `${w.quote.slice(0, 117)}...` : w.quote}"`, `  ${w.url}`);
  }
  return lines;
}
