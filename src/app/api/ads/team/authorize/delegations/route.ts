import { NextResponse } from "next/server";
import { changeDelegation, createDelegation, loadDelegations } from "@/lib/ads/team/delegation-server";
import { requireTeamAccess } from "@/lib/ads/team/server";
import { adsErrorResponse } from "@/lib/ads/workspace";

// Delegating an existing Meta campaign to the team is spend authority: a person signed in on komendly.com only.
// requireTeamAccess({ human: true }) refuses API keys and connected assistants, and the path sits under the
// /api/ads/team/authorize refusal in src/lib/agent-keys/policy.ts, so middleware refuses bearer keys here too.

export async function GET() {
  try {
    return NextResponse.json({ ok: true, ...(await loadDelegations(await requireTeamAccess({ human: true }))) });
  } catch (error) {
    return adsErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const access = await requireTeamAccess({ human: true });
    return NextResponse.json({ ok: true, delegation: await createDelegation(access, await request.json().catch(() => null)) });
  } catch (error) {
    return adsErrorResponse(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const access = await requireTeamAccess({ human: true });
    const body = (await request.json().catch(() => null)) as { id?: unknown } | null;
    if (!body || typeof body.id !== "string") return NextResponse.json({ ok: false, error: "Pick a delegation." }, { status: 400 });
    return NextResponse.json({ ok: true, delegation: await changeDelegation(access, body.id, body) });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
