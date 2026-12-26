import { NextResponse } from "next/server";
import { z } from "zod";
import { currentAgent } from "@/lib/agent-keys/context";
import { getCookieUser } from "@/lib/auth";
import { rateLimit } from "@/lib/ads/abuse";
import { addClient, renameWorkspace } from "@/lib/ads/client-workspaces-server";
import { AdsHttpError, adsErrorResponse, requireUser } from "@/lib/ads/workspace";

const Name = z.string().trim().min(1).max(60);
const Add = z.object({ name: Name, website: z.string().trim().max(300).optional() }).strict();
const Rename = z.object({ id: z.string().min(1).max(60), name: Name }).strict();

/** People only: an API key is bound to one workspace and never adds or renames clients. */
async function person(request: Request) {
  const user = await requireUser();
  if (currentAgent() || !(await getCookieUser())) throw new AdsHttpError(403, "person_only", "Sign in on komendly.com to manage clients.");
  if (request.headers.get("sec-fetch-site") === "cross-site") throw new AdsHttpError(403, "cross_site", "Not allowed.");
  if (!(await rateLimit(`client_workspaces:${user.id}`, 40, 3600))) throw new AdsHttpError(429, "rate_limited", "Too many changes. Please wait a while and try again.");
  return user;
}

/** Add a client and open it. */
export async function POST(request: Request) {
  try {
    const user = await person(request);
    const p = Add.safeParse(await request.json().catch(() => null));
    if (!p.success) throw new AdsHttpError(400, "invalid", "Type the client's name (60 letters at most).");
    return NextResponse.json(await addClient(user, p.data));
  } catch (error) {
    return adsErrorResponse(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const user = await person(request);
    const p = Rename.safeParse(await request.json().catch(() => null));
    if (!p.success) throw new AdsHttpError(400, "invalid", "Type a name (60 letters at most).");
    await renameWorkspace(user, p.data.id, p.data.name);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
