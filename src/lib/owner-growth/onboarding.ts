// Owner growth service onboarding (URL -> brief -> policy -> first action). Pure TS + zod.
// The website read itself is the engine's existing `brand_refresh` job (BrandProfile); this file turns what it saved into an
// editable brief proposal where every item carries its source URL or is marked as an assumption / missing.
import type { Brief } from "./contracts";

export interface ProposalItem { field: ProposalField; text: string; sourceUrl: string | null; assumed: boolean }
export type ProposalField = "businessName" | "offer" | "buyer" | "service" | "serviceArea" | "hours" | "proof" | "fact" | "bookingUrl";
export interface BriefProposal {
  businessName: ProposalItem | null;
  offers: ProposalItem[]; // candidates: owner confirms ONE
  buyer: ProposalItem | null;
  serviceArea: ProposalItem | null;
  zips: string[]; // ZIPs seen on the site (assumption until confirmed)
  hours: ProposalItem | null;
  proof: ProposalItem[];
  facts: ProposalItem[];
  missing: string[]; // plain words: what the site didn't tell us
}

/** The BrandProfile columns we read (same names as prisma). */
export interface ProfileLike {
  url: string; name: string | null; audience: string | null; mainOffer: string | null; landingPage: string | null;
  facts: unknown; proof: unknown; pains?: unknown;
}

const objs = (v: unknown): Array<Record<string, unknown>> => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : []);
const str = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const HOURS_RE = /\b(mon(day)?|tue(s|sday)?|wed(nesday)?|thu(rs|rsday)?|fri(day)?|sat(urday)?|sun(day)?|24\/7|open)\b[^.]{0,60}\b\d{1,2}(:\d{2})?\s?(am|pm)\b/i;
const AREA_RE = /\b(serv(ing|e|es|ice area)|locations?|areas? we serve)\b[^.]{0,120}/i;
const ZIP_RE = /\b\d{5}\b/g;

/** Turn a read website (BrandProfile) into a sourced brief proposal. Nothing here is confirmed until the owner says so. */
export function proposeBrief(p: ProfileLike): BriefProposal {
  const site = p.landingPage || p.url;
  const facts = objs(p.facts).map((f) => ({ text: clip(str(f.claim), 300), url: str(f.sourceUrl) || p.url })).filter((f) => f.text);
  const proof = objs(p.proof).map((f) => ({ text: clip(str(f.text), 300), url: str(f.sourceUrl) || p.url })).filter((f) => f.text);
  const all = [...facts, ...proof];
  const item = (field: ProposalField, text: string, sourceUrl: string | null, assumed: boolean): ProposalItem => ({ field, text, sourceUrl, assumed });

  const hoursHit = all.find((f) => HOURS_RE.test(f.text));
  const areaHit = all.find((f) => AREA_RE.test(f.text));
  const zips = [...new Set(all.flatMap((f) => f.text.match(ZIP_RE) ?? []))].slice(0, 50);
  const offers: ProposalItem[] = [];
  if (str(p.mainOffer)) offers.push(item("offer", clip(str(p.mainOffer), 200), site, true));
  for (const f of facts) if (offers.length < 4 && /\b(we (offer|provide|do|install|repair|specialize)|services?:)/i.test(f.text)) offers.push(item("service", clip(f.text, 200), f.url, true));

  const missing: string[] = [];
  if (!offers.length) missing.push("what you sell (your main offer or service)");
  if (!str(p.audience)) missing.push("who your best customers are");
  missing.push("how many new jobs you can take a week", "what counts as a win for you");
  return {
    businessName: str(p.name) ? item("businessName", clip(str(p.name), 120), p.url, false) : null,
    offers,
    // The model summarised the audience from the site: it's an assumption until the owner confirms it.
    buyer: str(p.audience) ? item("buyer", clip(str(p.audience), 300), site, true) : null,
    serviceArea: areaHit ? item("serviceArea", areaHit.text, areaHit.url, false) : null,
    zips,
    hours: hoursHit ? item("hours", hoursHit.text, hoursHit.url, false) : null,
    proof: proof.slice(0, 8).map((f) => item("proof", f.text, f.url, false)),
    facts: facts.slice(0, 12).map((f) => item("fact", f.text, f.url, false)),
    missing,
  };
}

/** What the owner must still confirm before Ozzy drafts with confidence (empty = brief is complete). */
export function briefGaps(b: Brief): string[] {
  const out: string[] = [];
  if (!b.offer && !b.services.length) out.push("one offer or service");
  if (!b.successDefinition) out.push("what counts as success");
  return out;
}

// ---------- milestones (time to first action) ----------
export interface Milestones {
  signupAt: number | null; briefConfirmedAt: number | null; firstTestActionAt: number | null; firstLiveActionAt: number | null; firstVerifiedResultAt: number | null;
}
export interface MilestoneMinutes { toBrief: number | null; toFirstTest: number | null; toFirstLive: number | null; toFirstVerified: number | null; firstActionWithin30: boolean | null }

/** Wall-clock minutes from signup to each milestone (the PRD's 30-minute target is measured on the first test OR live action). */
export function milestoneMinutes(m: Milestones): MilestoneMinutes {
  const since = (t: number | null) => (m.signupAt !== null && t !== null ? Math.max(0, Math.round((t - m.signupAt) / 6_000) / 10) : null);
  const first = [m.firstTestActionAt, m.firstLiveActionAt].filter((x): x is number => x !== null);
  const firstAction = first.length ? since(Math.min(...first)) : null;
  return { toBrief: since(m.briefConfirmedAt), toFirstTest: since(m.firstTestActionAt), toFirstLive: since(m.firstLiveActionAt), toFirstVerified: since(m.firstVerifiedResultAt), firstActionWithin30: firstAction === null ? null : firstAction <= 30 };
}

// ---------- install snippets ----------
export interface InstallSnippets { elementor: string[]; zapier: string[]; htmlForm: string; fetchCode: string; testCurl: string }

const escAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

export function installSnippets(inboundUrl: string, sampleZip = "10001"): InstallSnippets {
  return {
    elementor: [
      "Open the page in Elementor and click your Form widget.",
      "Content tab → Actions After Submit → add “Webhook”.",
      `In the new Webhook section, paste: ${inboundUrl}`,
      "Leave “Advanced Data” off. Name your fields Name, Email, Phone, ZIP, Service and Message (the labels are what we read).",
      "Update the page. Then submit your form once yourself: the inquiry shows up on your desk within a minute.",
    ],
    zapier: [
      "In Zapier (or Make, n8n), add an action “Webhooks → POST”.",
      `URL: ${inboundUrl}`,
      "Payload type: JSON (or form). Data: name, email, phone, zip, service, message. Optional: id (the form's submission id, to avoid duplicates).",
      "Email forwarding: use your email parser's webhook step with the same URL and map from, subject and body-plain.",
    ],
    htmlForm: `<form action="${escAttr(inboundUrl)}" method="POST">
  <input name="name" placeholder="Your name" required>
  <input name="email" type="email" placeholder="Email" required>
  <input name="phone" placeholder="Phone">
  <input name="zip" placeholder="ZIP code">
  <textarea name="message" placeholder="How can we help?" required></textarea>
  <button type="submit">Send</button>
</form>`,
    fetchCode: `await fetch("${inboundUrl}", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ id: submission.id, name, email, phone, zip, service, message }),
});`,
    testCurl: `curl -X POST '${inboundUrl}' -H 'content-type: application/json' -d '{"name":"Test Person","email":"you@example.com","zip":"${sampleZip}","message":"Hi, can someone come look at this next week?","test":true}'`,
  };
}

/** A realistic labelled test inquiry built from the brief (never sent for real: mode test). Worded for the business type. */
export function sampleInquiry(b: Brief, ownerEmail: string | null): Record<string, unknown> {
  const raw = b.offer || b.services[0] || "";
  const first = raw.split(/\s*(?:,|;|\band\b|\.)\s*/i).find((x) => x.trim().length >= 3)?.trim().slice(0, 80) || raw.slice(0, 80);
  const service = first || "your services";
  const what = /^[A-Z][a-z]/.test(service) ? service.charAt(0).toLowerCase() + service.slice(1) : service;
  const message = b.businessType === "online_store"
    ? `Hi! I'm looking at ${what} and I'm not sure which one is right for me. Could you help me choose?`
    : b.businessType === "professional_service"
      ? `Hi, I run a small team and we're looking for help with ${what}. Could we set up a time to talk about what that would look like?`
      : `Hi! I found you online and I'm interested in ${what}. What would be the next step?`;
  return {
    name: "Jordan (Komendly test)",
    email: ownerEmail ?? "test@example.com",
    zip: b.businessType === "local_service" || !b.businessType ? b.serviceZips[0] ?? undefined : undefined,
    service: /^[A-Z][a-z]+( [a-z]|$)/.test(service) ? service.charAt(0).toLowerCase() + service.slice(1) : service,
    message: `${message} (This is a Komendly test inquiry.)`,
    test: true,
    source: "webhook",
  };
}
