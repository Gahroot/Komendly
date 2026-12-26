// Web side of cold outbound: claim-link clicks, unsubscribes, admin actions. The engine does finding/sending.
import type { z } from "zod";
import { OutboundRunSchema, type OutboundAction } from "./server-schema";
import { prisma } from "@/lib/prisma";
import { emailDomain, isStopped } from "./policy";
import { claimGiftPath, systemGiftPath } from "@/lib/kly/claim";
import { KLY_SETTINGS_ID } from "@/lib/kly/settings";

export { OutboundActionSchema, OutboundRunSchema, type OutboundAction } from "./server-schema";

export function isLeadToken(v: string): boolean {
  return /^[A-Za-z0-9_-]{20,32}$/.test(v);
}

/** utm_campaign for a niche ("roofers" -> "roofers"). */
export function nicheCampaign(niche: string): string {
  return niche.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "outbound";
}

/** Claim link: returns the gift page path with outbound first-touch UTMs
 * (utm_content = claim token) plus the claim token for the kmd_kly attribution cookie. */
export async function claimRedirect(token: string, _ua?: string | null): Promise<{ path: string; claimToken: string } | null> {
  if (!isLeadToken(token)) return null;
  const lead = await prisma.outboundLead.findUnique({ where: { claimToken: token }, select: { id: true, giftToken: true, niche: true, status: true, clickedAt: true, system: true } });
  if (!lead?.giftToken) return null;
  // Growth-system leads (Kly review_gifts / new_business) carry their own utm_source for first-touch attribution.
  if (lead.system === "review_gifts" || lead.system === "new_business") return { path: systemGiftPath(lead.system, lead.giftToken, nicheCampaign(lead.niche), token), claimToken: token };
  // No click is recorded here: mail scanners follow every link within seconds of delivery (often with browser UAs).
  // The click counts when the gift page's JS beacon fires (recordHumanClick), which scanners don't run.
  return { path: claimGiftPath(lead.giftToken, nicheCampaign(lead.niche), token), claimToken: token };
}

/** Opening the page and sitting still this soon after the email went out is a mail scanner, not a reader. */
export const SCANNER_WINDOW_MS = 60_000;

/**
 * 26 Dec 2026: 18 of 19 "human" gift views came 15-26 s after the send, all from dwell time alone: sandboxes that keep a
 * focused page open. Each one stopped the follow-up, scored the copy and drew free ads for nobody. A touch, scroll or
 * key press always counts; dwell counts only once the email has been out for a minute.
 */
export function isScannerDwell(signal: "input" | "dwell" | null, lastSentAt: Date | null, now: Date = new Date()): boolean {
  if (signal !== "dwell" || !lastSentAt) return false;
  return now.getTime() - lastSentAt.getTime() < SCANNER_WINDOW_MS;
}

export async function isScannerView(giftToken: string, signal: "input" | "dwell" | null, now: Date = new Date()): Promise<boolean> {
  if (signal !== "dwell") return false;
  const lead = await prisma.outboundLead.findUnique({ where: { giftToken }, select: { lastSentAt: true } });
  return isScannerDwell(signal, lead?.lastSentAt ?? null, now);
}

/** A real person opened the outbound gift page (JS view beacon): that's the click. Idempotent. */
export async function recordHumanClick(giftToken: string, now: Date = new Date()): Promise<boolean> {
  const lead = await prisma.outboundLead.findUnique({ where: { giftToken }, select: { id: true, status: true, clickedAt: true, system: true } });
  if (!lead || lead.clickedAt) return false;
  const promote = ["ad_made", "queued", "sent", "opened"].includes(lead.status);
  const r = await prisma.outboundLead.updateMany({ where: { id: lead.id, clickedAt: null }, data: { clickedAt: now, ...(promote ? { status: "clicked" } : {}) } });
  // Growth systems run by Kly count "gift viewed" as an AdsEvent (props.system) for the dashboard.
  if (r.count === 1 && lead.system) await prisma.adsEvent.create({ data: { name: "system_gift_viewed", props: { system: lead.system, leadId: lead.id } } }).catch(() => undefined);
  return r.count === 1;
}

/** Unsubscribe by token: suppress the address (never email again) and stop the lead. Idempotent. */
export async function unsubscribeLead(token: string): Promise<{ email: string } | null> {
  if (!isLeadToken(token)) return null;
  const lead = await prisma.outboundLead.findUnique({ where: { unsubToken: token }, select: { id: true, email: true, status: true } });
  if (!lead) return null;
  const email = lead.email.toLowerCase();
  await prisma.outboundSuppression.upsert({ where: { value: email }, create: { value: email, kind: "email", reason: "unsubscribe" }, update: {} });
  if (!isStopped(lead.status) || lead.status === "failed") await prisma.outboundLead.update({ where: { id: lead.id }, data: { status: "unsubscribed" } });
  return { email };
}

/** Admin: suppress an email or a whole domain by hand. */
export async function suppressManual(value: string): Promise<void> {
  const v = value.trim().toLowerCase();
  const kind = v.includes("@") ? "email" : "domain";
  await prisma.outboundSuppression.upsert({ where: { value: kind === "domain" ? emailDomain(`x@${v}`) : v }, create: { value: kind === "domain" ? emailDomain(`x@${v}`) : v, kind, reason: "manual" }, update: {} });
}

/** Queue a lead-finding run (the engine picks it up within a minute). */
export async function requestOutboundRun(input: z.infer<typeof OutboundRunSchema>, createdBy: string | null): Promise<{ id: string }> {
  return prisma.outboundRun.create({ data: { niche: input.niche, cities: input.cities, count: input.count, createdBy }, select: { id: true } });
}

export async function applyOutboundAction(a: OutboundAction, adminId: string): Promise<Record<string, unknown>> {
  switch (a.action) {
    case "pause":
      await prisma.outboundMailbox.update({ where: { id: a.mailboxId }, data: { paused: true, pausedReason: "admin" } });
      return { ok: true };
    case "resume":
      await prisma.outboundMailbox.update({ where: { id: a.mailboxId }, data: { paused: false, pausedReason: null } });
      return { ok: true };
    case "run":
      return requestOutboundRun(a, adminId);
    case "kill_switch":
      await prisma.adsFeatureFlag.upsert({ where: { key: "outbound" }, create: { key: "outbound", enabled: a.enabled }, update: { enabled: a.enabled } });
      return { ok: true };
    case "suppress":
      await suppressManual(a.value);
      return { ok: true };
    case "settings":
      await prisma.klySettings.upsert({ where: { id: KLY_SETTINGS_ID }, create: { id: KLY_SETTINGS_ID, ...a.settings, updatedBy: adminId }, update: { ...a.settings, updatedBy: adminId } });
      return { ok: true };
  }
}
