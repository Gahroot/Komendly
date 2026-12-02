// The founder's one-tap approve / don't-publish page, linked from Monday's scoreboard email. Signed link (proofok), no
// login. GET only shows the story (and plays the video); POST records the decision.
import { NextRequest } from "next/server";
import { loadSubmissionForReview, recordDecision } from "@/lib/ads/proof-loop-server";
import { PROOF_REWARD } from "@/lib/ads/proof-loop";
import { proofHtml, PROOF_BUTTON, PROOF_BUTTON_GOLD, submissionIdFromLink } from "@/lib/ads/proof-http";
import { escapeHtml } from "@/lib/email/layout";

export const dynamic = "force-dynamic";

const DEAD = "<h1>That link didn't work</h1><p>Open the latest Monday email and tap it again.</p>";

export async function GET(request: NextRequest) {
  const id = submissionIdFromLink(request);
  if (!id) return proofHtml("Link not valid", DEAD, 400);
  const s = await loadSubmissionForReview(id);
  if (!s) return proofHtml("Not found", "<h1>I can't find that one</h1>", 404);
  const action = escapeHtml(request.nextUrl.pathname + request.nextUrl.search);
  const state = s.decision === "approved" ? "Live on the site now." : s.decision === "rejected" ? "Not published." : "Waiting for you.";
  const video = s.videoUrl ? `<video src="${escapeHtml(s.videoUrl)}" controls playsinline preload="metadata" style="width:100%;max-height:60vh;border-radius:12px;background:#000;margin:12px 0"></video>` : "";
  const flags = [!s.consent ? "NO consent to show it" : "", s.answer !== "results" ? "private feedback, not a story" : ""].filter(Boolean);
  const body = `<h1 style="font-size:20px">${escapeHtml(s.displayName || "(no name)")}${s.business ? `, ${escapeHtml(s.business)}` : ""}</h1>
<p style="font-size:13px;opacity:.7">${escapeHtml(state)}${flags.length ? ` ${escapeHtml(flags.join(". "))}.` : ""}</p>
<blockquote style="margin:14px 0;font-size:17px;line-height:1.4;text-align:left">${escapeHtml(s.quote)}</blockquote>${video}
<p style="font-size:12px;opacity:.7">Shown word for word, with "one customer's own words, shared for ${PROOF_REWARD.credits} free credits, results vary". Check the video says nothing we can't stand behind.</p>
<form method="post" action="${action}"><button type="submit" name="decision" value="approved" style="${PROOF_BUTTON_GOLD}"${s.consent && s.answer === "results" ? "" : " disabled"}>Publish it</button><button type="submit" name="decision" value="rejected" style="${PROOF_BUTTON}">Don't publish</button></form>`;
  return proofHtml("Proof waiting for your OK", body);
}

export async function POST(request: NextRequest) {
  const id = submissionIdFromLink(request);
  if (!id) return proofHtml("Link not valid", DEAD, 400);
  const s = await loadSubmissionForReview(id);
  if (!s) return proofHtml("Not found", "<h1>I can't find that one</h1>", 404);
  const form = await request.formData().catch(() => null);
  const decision = form?.get("decision");
  if (decision !== "approved" && decision !== "rejected") return proofHtml("Pick one", "<h1>Pick one of the buttons</h1>", 400);
  // Never publish without a ticked consent or something that is not a story.
  if (decision === "approved" && (!s.consent || s.answer !== "results")) return proofHtml("Can't publish", "<h1>I can't publish that one</h1><p>The customer didn't agree to it being shown.</p>", 400);
  await recordDecision(id, decision, "founder");
  return proofHtml("Done", decision === "approved" ? "<h1>Live</h1><p>It shows on the site within a few minutes.</p>" : "<h1>Not published</h1><p>Done.</p>");
}
