// Owner growth service, hourly (Vercel Cron, vercel.json). Bearer CRON_SECRET.
// 1. Stripe read-only sync for connected workspaces (payments + refunds -> verified results; freshness for coverage).
// 2. Catch-up mirror of recent Meta lead-ad leads into GrowthOpportunity (the leadgen webhook mirrors them live).
// 2b. QuickBooks Online polling fallback (CDC since the last cursor) for connected workspaces; webhooks cover real time.
// 3. Weekly results email to opted-in owners: AdsFeatureFlag sys_growth_digest (EMERGENCY_FLAGS; missing/off = nothing sent).
import { NextResponse } from "next/server";
import { syncDueQuickBooks } from "@/lib/owner-growth/providers-server";
import { mirrorRecentMetaLeads, sendDueDigests, syncDueStripe } from "@/lib/owner-growth/results-server";
import { sendWeekTrialReminders } from "@/lib/ads/week-trial-server";
import { sendWeekTrialNudges } from "@/lib/ads/week-trial-nudge";
import { sendPendingRenewalReports } from "@/lib/owner-growth/report-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const now = new Date();
  const out: Record<string, unknown> = {};
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try {
      out[name] = await fn();
    } catch (e) {
      console.error(`[owner-growth cron] ${name} failed`, e);
      out[name] = { error: e instanceof Error ? e.message : String(e) };
    }
  };
  await Promise.all([
    step("stripe", () => syncDueStripe(now)),
    step("quickbooks", () => syncDueQuickBooks(now)),
    step("metaLeads", () => mirrorRecentMetaLeads(now)),
  ]);
  // Owed before the first charge of a 7-day free week, so it runs before the optional reports.
  await step("week_trial_reminders", () => sendWeekTrialReminders(now));
  await step("week_trial_nudges", () => sendWeekTrialNudges(now));
  await step("digest", () => sendDueDigests(new URL(request.url).origin, now));
  await step("renewal_report", () => sendPendingRenewalReports(new URL(request.url).origin, now));
  return NextResponse.json({ ok: true, ...out });
}
