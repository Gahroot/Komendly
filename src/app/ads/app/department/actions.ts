"use server";
// "Make my plan" / "Write my hooks": asks Ozzy to start what is due, using the same rules as opening the Ad Department home
// (members only, nothing is made twice, nothing is re-made while a good version exists, paused when ADS_BONUSES=0).
import { getCurrentUser } from "@/lib/auth";
import { loadAdDepartment } from "@/lib/ads/bonuses/server";
import { BonusKindSchema } from "@/lib/ads/bonuses/contracts";
import { getOrCreateWorkspace } from "@/lib/ads/workspace";

export async function startBonusAction(kind: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!BonusKindSchema.safeParse(kind).success) return { ok: false, error: "Something went wrong. Refresh the page and try again." };
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Please sign in again." };
  try {
    const ws = await getOrCreateWorkspace(user);
    const view = await loadAdDepartment(ws);
    return view.member ? { ok: true } : { ok: false, error: "This comes with Ozzy Ad Department." };
  } catch {
    return { ok: false, error: "Something went wrong. Try again in a minute." };
  }
}
