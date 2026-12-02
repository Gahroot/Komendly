// The "tell me more" form: what happened (or what wasn't right), optional video, the consent tick. Gives the
// thank-you (same whatever they say), then screens a written story after the response (after()): live only if it passes,
// otherwise it waits for the founder's one-tap OK in Monday's email.
import { after, NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { alreadySubmitted, autoDecide, proofPerson, recordDecision, submitProof } from "@/lib/ads/proof-loop-server";
import { opensForm, PROOF_VIDEO, proofInputProblem, type ProofInput } from "@/lib/ads/proof-loop";
import { objectSize } from "@/lib/ads/storage";
import { userIdFromCookie } from "@/lib/ads/proof-http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const Body = z.object({
  answer: z.enum(["results", "not_right"]),
  business: z.string().max(120).default(""),
  made: z.string().max(300).default(""),
  happened: z.string().max(1200),
  displayName: z.string().max(80).default(""),
  consent: z.boolean().default(false),
  videoKey: z.string().max(200).nullable().default(null),
});

const fail = (status: number, error: string, message: string) => NextResponse.json({ error, message }, { status });

export async function POST(request: NextRequest) {
  const userId = userIdFromCookie(request);
  const person = userId ? await proofPerson(userId) : null;
  if (!person) return fail(401, "expired", "This link has expired. Reply to my email and I'll sort it out.");
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success || !opensForm(parsed.data.answer)) return fail(400, "invalid", "Something went wrong. Please check the form and try again.");
  const input: ProofInput = { ...parsed.data, consent: parsed.data.answer === "results" ? parsed.data.consent : false };
  const problem = proofInputProblem(input);
  if (problem) return fail(400, "invalid", problem);
  if (await alreadySubmitted(person.workspaceId)) return NextResponse.json({ ok: true, already: true, credits: 0, editorPass: false });

  let videoBytes: number | null = null;
  if (input.videoKey) {
    if (!input.videoKey.startsWith(`proof/${person.workspaceId}/`) || input.videoKey.includes("..")) return fail(400, "invalid", "Something went wrong with the video. Please try again.");
    videoBytes = await objectSize(input.videoKey).catch(() => null);
    if (!videoBytes || videoBytes > PROOF_VIDEO.maxBytes) return fail(400, "video", "The video didn't finish uploading. Please try again, or send the form without it.");
  }

  const saved = await submitProof(person, input, videoBytes);
  // Private feedback is never shown anywhere. A story with a video, or without consent, waits for a person.
  if (input.answer !== "results" || !input.consent) await recordDecision(saved.id, "rejected", "auto", input.answer !== "results" ? "private feedback" : "no consent to show");
  else after(() => autoDecide(saved.id, input));
  return NextResponse.json({ ok: true, credits: saved.credits, editorPass: saved.editorPass });
}
