// The "How did your ads do?" loop, pure rules: the answers, what may go live by itself, the thank-you, signed links, the Monday block.
import { describe, expect, it } from "vitest";
import {
  opensForm, PROOF_ANSWERS, PROOF_PUBLIC_NOTE, PROOF_REWARD, PROOF_REWARD_LINE, PROOF_REWARD_LINE_FEEDBACK, proofAnswer, proofDigestLines, proofInputProblem, storyNeedsPerson, verdictApproves, wantsAutoCheck,
} from "../proof-loop";
import { signEmailToken, verifyEmailToken } from "../lifecycle/tokens";

const BANNED = [/unlimited/i, /guarantee/i, /\bROI\b/i, /free month/i, /website2ads/i, /autopilot/i, /more (leads|sales|customers)/i];
const GOOD = "I posted the Facebook ads on Monday and two people called me by Wednesday. The words sounded just like me.";

describe("the four answers", () => {
  it("are fixed, in plain words, and only two open a form", () => {
    expect(PROOF_ANSWERS.map((a) => a.key)).toEqual(["results", "early", "not_posted", "not_right"]);
    expect(PROOF_ANSWERS.map((a) => opensForm(a.key))).toEqual([true, false, false, true]);
    expect(proofAnswer("results")).toBe("results");
    expect(proofAnswer("__proto__")).toBeNull();
    expect(proofAnswer(undefined)).toBeNull();
  });
  it("no answer label promises anything", () => {
    for (const a of PROOF_ANSWERS) for (const re of BANNED) expect(a.label).not.toMatch(re);
  });
});

describe("the form", () => {
  it("a story needs a few real sentences, a name when they agree to be shown", () => {
    expect(proofInputProblem({ answer: "results", happened: "Great", displayName: "Sam", consent: true, videoKey: null })).toMatch(/a bit more/);
    expect(proofInputProblem({ answer: "results", happened: GOOD, displayName: "", consent: true, videoKey: null })).toMatch(/name/);
    expect(proofInputProblem({ answer: "results", happened: GOOD, displayName: "", consent: false, videoKey: null })).toBeNull();
    expect(proofInputProblem({ answer: "results", happened: GOOD, displayName: "Sam", consent: true, videoKey: null })).toBeNull();
    expect(proofInputProblem({ answer: "results", happened: "x".repeat(601), displayName: "Sam", consent: true, videoKey: null })).toMatch(/long/);
  });
  it("private feedback needs only a little text and never a name or consent", () => {
    expect(proofInputProblem({ answer: "not_right", happened: "short", displayName: "", consent: false, videoKey: null })).not.toBeNull();
    expect(proofInputProblem({ answer: "not_right", happened: "The pictures didn't match my work.", displayName: "", consent: false, videoKey: null })).toBeNull();
  });
});

describe("the thank-you", () => {
  it("is the same whatever they say, and the copy says so (disclosed incentive)", () => {
    expect(PROOF_REWARD.credits).toBe(20);
    expect(PROOF_REWARD_LINE).toMatch(/whatever you say, good or bad/);
    expect(PROOF_REWARD_LINE).toContain("20 free credits");
    expect(PROOF_REWARD_LINE).toMatch(/30-day editor pass/);
    for (const re of BANNED) expect(PROOF_REWARD_LINE).not.toMatch(re);
  });
  it("the private-feedback form gets the same credits and never mentions a video bonus it has no button for", () => {
    expect(PROOF_REWARD_LINE_FEEDBACK).toContain("20 free credits");
    expect(PROOF_REWARD_LINE_FEEDBACK).toMatch(/whatever you say, good or bad/);
    expect(PROOF_REWARD_LINE_FEEDBACK).not.toMatch(/video|editor/i);
  });
  it("every shown quote says it is one person's words, that it was a thank-you, and that results vary", () => {
    expect(PROOF_PUBLIC_NOTE).toMatch(/own words/);
    expect(PROOF_PUBLIC_NOTE).toMatch(/20 free credits/);
    expect(PROOF_PUBLIC_NOTE).toMatch(/Results vary/);
    expect(PROOF_PUBLIC_NOTE).toMatch(/can't promise/);
  });
});

describe("what can go live without a person looking", () => {
  it("a normal happy story passes the plain checks, and so does Max's own words", () => {
    expect(storyNeedsPerson(GOOD)).toBeNull();
    expect(storyNeedsPerson("We actually closed, within 24 hours, $5000 worth of business.")).toBeNull();
  });
  it("anything with contact details, a link, a promise about us, unhappy words or rude words waits for the founder", () => {
    const cases: Array<[string, RegExp]> = [
      [`${GOOD} Visit sams-plumbing.com now`, /web address/],
      [`${GOOD} Email me at sam@sams.com`, /email/],
      [`${GOOD} Call 555 123 4567 for more`, /phone/],
      [`${GOOD} Komendly guarantees you more customers.`, /promise/],
      [`${GOOD} It was unlimited and amazing, honestly.`, /promise/],
      ["I got no calls at all and it was a waste of my time, honestly.", /unhappy/],
      [`${GOOD} What the fuck, it works.`, /rude/],
      ["Nice.", /length/],
      ["x".repeat(601), /length/],
    ];
    for (const [text, why] of cases) expect(storyNeedsPerson(text)).toMatch(why);
  });
  it("only a written story from the 'calls or leads' answer, with consent and no video, is even checked by the AI", () => {
    const base = { answer: "results", consent: true, videoKey: null, happened: GOOD };
    expect(wantsAutoCheck(base)).toBe(true);
    expect(wantsAutoCheck({ ...base, consent: false })).toBe(false);
    expect(wantsAutoCheck({ ...base, videoKey: "proof/w/x.mp4" })).toBe(false);
    expect(wantsAutoCheck({ ...base, answer: "not_right" })).toBe(false);
    expect(wantsAutoCheck({ ...base, answer: "early" })).toBe(false);
    expect(wantsAutoCheck({ ...base, happened: "x".repeat(601) })).toBe(false);
  });
  it("the AI check approves only when all three answers are exactly right; anything odd is a no", () => {
    expect(verdictApproves({ positive: true, firstPerson: true, promisesResults: false })).toBe(true);
    for (const v of [{ positive: false, firstPerson: true, promisesResults: false }, { positive: true, firstPerson: false, promisesResults: false }, { positive: true, firstPerson: true, promisesResults: true }, { positive: true, firstPerson: true }, { positive: "true", firstPerson: true, promisesResults: false }, null, "yes", 1, undefined]) {
      expect(verdictApproves(v)).toBe(false);
    }
  });
});

describe("signed links", () => {
  const secret = "test-secret";
  it("the check-in link (proof) and the founder's link (proofok) round trip, and nothing else is accepted in their place", () => {
    expect(verifyEmailToken(signEmailToken({ p: "proof", u: "u1" }, secret), secret)).toEqual({ p: "proof", u: "u1" });
    expect(verifyEmailToken(signEmailToken({ p: "proofok", s: "s1" }, secret), secret)).toEqual({ p: "proofok", s: "s1" });
    expect(verifyEmailToken(signEmailToken({ p: "proof", u: "u1" }, secret), "other")).toBeNull();
    const t = signEmailToken({ p: "proofok", s: "s1" }, secret);
    expect(verifyEmailToken(t.replace(/^[^.]+/, Buffer.from(JSON.stringify({ p: "proofok", s: "s2" })).toString("base64url")), secret)).toBeNull();
    // an unsubscribe token is not a check-in token
    expect(verifyEmailToken(signEmailToken({ p: "unsub", u: "u1" }, secret), secret)?.p).toBe("unsub");
  });
});

describe("Monday's email block", () => {
  const stats = { asked: 20, answers: { results: 3, early: 5, not_posted: 8, not_right: 1 }, stories: 2, privateFeedback: 1, live: 1, waiting: 1 };
  const startsAt = new Date("2026-12-07T14:00:00Z");
  it("before the first send it just says when it starts", () => {
    const l = proofDigestLines({ startsAt, now: new Date("2026-12-02T12:00:00Z"), stats: { ...stats, asked: 0 }, waiting: [] }).join("\n");
    expect(l).toMatch(/Starts Mon, 7 Dec|Starts Mon 7 Dec|Starts .*7/);
    expect(l).toMatch(/Nothing sent yet/);
  });
  it("after, it gives the numbers and each story waiting with its link", () => {
    const l = proofDigestLines({ startsAt, now: new Date("2026-12-14T14:00:00Z"), stats, waiting: [{ displayName: "Sam", business: "Sam's Plumbing", quote: GOOD, hasVideo: true, url: "https://x/y" }] }).join("\n");
    expect(l).toMatch(/Asked 20/);
    expect(l).toMatch(/calls or leads 3, too early 5, not posted yet 8, not right 1/);
    expect(l).toMatch(/Live on the site: 1/);
    expect(l).toMatch(/WAITING FOR YOUR OK \(1\)/);
    expect(l).toContain("Sam, Sam's Plumbing [video]");
    expect(l).toContain("https://x/y");
  });
});
