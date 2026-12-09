// Server side of the Kly gift-page experiment (landing-experiment.ts): which variant a gift's lead was assigned.
import { prisma } from "@/lib/prisma";
import { isLandingKey, LANDING_CONTROL, LANDING_DIMENSION, maskEmail, type LandingKey } from "./landing-experiment";

export interface OutboundLanding {
  variant: LandingKey;
  leadId: string;
  claimToken: string;
  email: string;
  maskedEmail: string;
}

/** The Kly lead behind an outbound gift + its landing arm (control when unassigned, e.g. sent before the experiment). Null = not a Kly lead. */
export async function outboundLanding(giftToken: string): Promise<OutboundLanding | null> {
  const lead = await prisma.outboundLead.findUnique({ where: { giftToken }, select: { id: true, email: true, claimToken: true, armIds: true, system: true } });
  if (!lead || lead.system || !lead.email) return null;
  const arm = lead.armIds.length ? await prisma.klyArm.findFirst({ where: { id: { in: lead.armIds }, dimension: LANDING_DIMENSION }, select: { key: true } }) : null;
  return { variant: isLandingKey(arm?.key) ? arm.key : LANDING_CONTROL, leadId: lead.id, claimToken: lead.claimToken, email: lead.email.trim().toLowerCase(), maskedEmail: maskEmail(lead.email) };
}
