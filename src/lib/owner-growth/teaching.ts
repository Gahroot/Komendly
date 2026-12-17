/** One redacted, verified question. The parent owns deduplication and purchase linkage. */
export interface TeachingRow {
  message: string;
  at: string;
  handoff: boolean;
  feedback: "answered" | "unclear" | "price" | "missing" | null;
  paid: boolean;
}

// First match wins: a question can only contribute once. Visitor text is evidence,
// never a source for the answer, even when several people make the same claim.
const topics: [string, RegExp, string][] = [
  ["Cancellation", /\b(cancel\w*|unsubscribe|stop (paying|my subscription)|end my plan)\b/, "Our cancellation policy is [steps and when access ends]."],
  ["Refunds", /\b(refund\w*|money back|guarantees?)\b/, "Our refund policy is [eligibility and how to request a refund]."],
  ["Ad spend", /\b(ads? (spend|budget)|media spend|advertising budget)\b/, "The plan handles ad spend as follows: [who pays the platform]."],
  ["Publishing ads", /\b(publish\w*|post(s|ing)?|run(s|ning)? (my |the |our )?ads|launch\w*)\b/, "For publishing ads, [who posts them and who approves them]."],
  ["Trials", /\b(trials?|try it|try before|free (ads|plan)|test it)\b/, "Our trial policy is [what you can try and how to start]."],
  ["Integrations", /\b(integrat\w*|connect\w*|sync\w*|compatible|shopify|woocommerce|wordpress|zapier)\b/, "Our supported integrations are [tools and connection steps]."],
  ["Setup time", /\b(how (long|soon|fast|quickly)|turnaround|ready by|delivery time)\b/, "The usual timeline is [what happens first and when]."],
  ["Pricing", /\b(pric\w*|costs?|how much|discount\w*|expensive|afford\w*|fees?|coupon\w*)\b/, "For current pricing, [where to check the terms before checkout]."],
  ["Billing", /\b(renew\w*|bill\w*|charged?|payments?|cards?|invoices?|annual\w*|monthly)\b/, "Billing works as follows: [when billing starts and how renewal works]."],
  ["Studio videos", /\b(studio|videos?|clips?|reels?)\b/, "Ozzy Studio supports [video formats, duration and what is included]."],
  ["Ad sizes", /\b(aspect ratios?|ad sizes?|square ads?|story sizes?|portrait ads?)\b/, "The available ad sizes are [formats and how to select them]."],
  ["Credit usage", /\bcredits?\b/, "Credits are used for [what counts and what is included]."],
  ["Plan contents", /\b(includ\w*|plans?|packages?|how many|what do i get|comes with)\b/, "The plan includes [deliverables and limits]."],
  ["Getting started", /\b(get started|set ?up|onboard\w*|sign up|how do i start)\b/, "To get started, [first step and what you need]."],
];

function topicFor(message: string) {
  const words = message.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const match = topics.find(([, pattern]) => pattern.test(words));
  if (match) return { key: match[0], title: match[0], draft: match[2] };
  // Keep unrecognized repeats separate instead of creating a misleading "other" cluster.
  if (!/\p{L}/u.test(words) || /^(redacted|removed|email|phone|name)$/.test(words)) return null;
  return { key: `repeat:${words}`, title: "Repeated question", draft: "For [topic], [explain the policy or next step]." };
}

export interface TeachingTopic {
  key: string;
  title: string;
  draft: string;
  count: number;
  handoffs: number;
  evidence: TeachingRow[];
  relatedFact?: string;
}

export function recurringTopics(history: readonly TeachingRow[], facts: readonly string[] = []): TeachingTopic[] {
  // A keyword match is a reason to review the existing fact, not proof that it answers the question.
  const related = new Map<string, string>();
  for (const fact of facts) {
    const topic = topicFor(fact);
    if (topic && !factIssue(fact, [])) related.set(topic.key, fact);
  }
  const groups = new Map<string, TeachingTopic>();
  for (const row of history) {
    const topic = topicFor(row.message);
    if (!topic) continue;
    const group: TeachingTopic = groups.get(topic.key) ?? { ...topic, count: 0, handoffs: 0, evidence: [], relatedFact: related.get(topic.key) };
    group.count++;
    if (row.handoff) group.handoffs++;
    group.evidence.push(row);
    groups.set(topic.key, group);
  }
  return [...groups.values()]
    .filter(group => group.count >= 2)
    .sort((a, b) => b.handoffs - a.handoffs || b.count - a.count)
    .map(group => {
      const examples = group.evidence.sort((a, b) => Number(b.handoff) - Number(a.handoff) || Date.parse(b.at) - Date.parse(a.at));
      const first = examples[0];
      const second = examples.find(row => row.message !== first.message);
      return { ...group, evidence: second ? [first, second] : [first] };
    });
}

// Only explicit buyer feedback indicates a blocker. Neither a pricing question,
// a handoff nor a missing payment implies an objection or a lost sale.
export function blockerInsights(history: readonly TeachingRow[]) {
  const reasons = [
    ["price", "Price"], ["missing", "Something missing"], ["unclear", "Unclear answer"],
    ["answered", "Question answered"], [null, "No feedback"],
  ] as const;
  const rows = reasons.map(([feedback, label]) => {
    const matches = history.filter(row => row.feedback === feedback);
    return { feedback, label, count: matches.length, linked: matches.filter(row => row.paid).length };
  });
  const blockers = rows.filter(row => row.feedback !== null && row.feedback !== "answered");
  return {
    rows, total: history.length, linked: history.filter(row => row.paid).length,
    reported: blockers.reduce((n, row) => n + row.count, 0),
    reportedLinked: blockers.reduce((n, row) => n + row.linked, 0),
  };
}

const normalize = (text: string) => text.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ").replace(/[.!]+$/, "").trimEnd();

/** UX guard only. The approval endpoint must still enforce brief and price rules. */
export function factIssue(answer: string, facts: readonly string[]): string | null {
  const text = normalize(answer);
  if (!/\p{L}/u.test(text) || /[\[\]]|(?:\bis|\bare|\bincludes|:|,)$/.test(text)) return "Replace the brackets with a fact you can verify.";
  if (answer.trim().length > 300) return "Shorten the answer to 300 characters.";
  if (/\p{Sc}|%|\b(usd|eur|gbp|cad|aud|dollars?|pounds?|euros?|bucks|cents?|free|complimentary)\b/u.test(text)
    || /\d[\d,.]*\s*(usd|eur|gbp|cad|aud|per\b|dollars?|bucks|euros?|cents?|\/\s*(mo|yr|month|year|hour|hr)|a (month|year|week))/.test(text)
    || /\b(costs?|prices?|fees?|pay|charge|discount|monthly|annually)\b.*\d|\b(from|only) \d+(\.\d+)?$/.test(text)) {
    return "Leave out prices and discounts. Explain where to check the current terms instead.";
  }
  if (facts.some(fact => normalize(fact) === text)) return "This fact is already in Ozzy’s brief.";
  if (facts.length >= 30) return "The brief has 30 facts. Remove one before adding another.";
  return null;
}
