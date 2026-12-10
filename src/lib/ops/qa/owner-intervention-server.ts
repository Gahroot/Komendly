// Server-side wrapper: admin routes call this AFTER the action succeeded. Never throws (recordOwnerIntervention swallows errors).
import { prisma } from "@/lib/prisma";
import { recordOwnerIntervention, type InterventionOpts } from "./owner-intervention";

export async function recordAdminIntervention(kind: string, note: string, opts: InterventionOpts = {}): Promise<void> {
  await recordOwnerIntervention(prisma, kind, note, { via: "admin", ...opts });
}
