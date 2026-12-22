// What /ads/team shows for a mandate Ozzy (Captain) created WITHOUT a lead campaign of its own: a "turn these ads back on"
// approval or a sales launch (captain-max.ts isSalesOnlyMandate: launchedAt set, campaignId null). The team only watches the
// campaigns handed to it (MarketingDelegation), each under its own Captain daily maximum, inside the mandate's monthly limit.
// Pure and client-safe: the Prisma read is in ./watch-server.ts.
import { isSalesOnlyMandate, type CaptainMaxima } from "./captain-max";
import { monthKey, type LabeledNumber } from "./contracts";

type MandateLike = { status: string; launchedAt: Date | string | null; campaignId: string | null };

/** Lead-only UI (ZIPs, lead form, lead tiles, the Leads list) only makes sense when the mandate has its own lead campaign. */
export function showsLeadUi(m: Pick<MandateLike, "launchedAt" | "campaignId">): boolean {
  return !isSalesOnlyMandate(m);
}

/** Does this owner have a live Ozzy-created no-lead mandate (one the watch panel must show, whatever the plan)? */
export function watchesOwnerCampaigns(m: MandateLike | null | undefined): boolean {
  return !!m && m.status !== "stopped" && isSalesOnlyMandate(m);
}

export interface WatchCampaignView {
  /** MarketingDelegation id (the owner-only revoke route takes it). */
  id: string;
  metaCampaignId: string;
  name: string;
  /** active | revoking */
  status: string;
  state: string;
  stateReason: string | null;
  /** Captain hard daily maximum for this campaign (null = no record found: the team doesn't operate it on Ad Department). */
  dailyMaxMinor: number | null;
  /** The daily budget ceiling the owner approved for it on Meta (the team never sets more). */
  metaBudgetMinor: number;
  /** Month-to-date measured spend since it was handed over (unknown = not read yet this month, never 0). */
  monthSpend: LabeledNumber;
  keepRunningOnCancel: boolean;
  consentedAt: string;
  lastCheckedAt: string | null;
}

export interface OzzyWatchView {
  currency: string;
  monthlyLimitMinor: number;
  mandateStatus: string;
  mandateState: string;
  stateReason: string | null;
  approvedText: string;
  approvedAt: string;
  termsVersion: string;
  campaigns: WatchCampaignView[];
  monthSpend: LabeledNumber;
  todaySpend: LabeledNumber;
}

const TODAY_UNKNOWN: LabeledNumber = {
  value: null, certainty: "unknown",
  note: "Not stored on this page. The team reads today's spend from Meta about every 15 minutes and pauses a campaign when it reaches its daily maximum.",
};

/** Months an account in any time zone can be in right now (UTC-12 .. UTC+14). */
function currentMonths(now: Date): Set<string> {
  return new Set([monthKey(now, "Etc/GMT+12"), monthKey(now, "UTC"), monthKey(now, "Pacific/Kiritimati")]);
}

export function buildWatchView(i: {
  mandate: {
    status: string; state: string; stateReason: string | null; monthlyLimitMinor: number; currency: string;
    authorizationText: string; authorizedAt: Date; termsVersion: string;
  };
  delegations: Array<{
    id: string; metaCampaignId: string; campaignName: string | null; status: string; state: string; stateReason: string | null;
    dailyBudgetCeilingMinor: number; keepRunningOnCancel: boolean; consentedAt: Date; lastCheckedAt: Date | null;
    lastSpendMinor: number | null; lastSpendMonth: string | null;
  }>;
  maxima: CaptainMaxima;
  now: Date;
}): OzzyWatchView {
  const months = currentMonths(i.now);
  const campaigns: WatchCampaignView[] = i.delegations
    .filter((d) => d.status === "active" || d.status === "revoking")
    .map((d) => {
      const known = d.lastSpendMinor != null && d.lastSpendMonth != null && months.has(d.lastSpendMonth);
      return {
        id: d.id, metaCampaignId: d.metaCampaignId, name: d.campaignName || `Campaign #${d.metaCampaignId}`, status: d.status, state: d.state, stateReason: d.stateReason,
        dailyMaxMinor: i.maxima.campaigns.get(d.metaCampaignId)?.dailyMaxMinor ?? null, metaBudgetMinor: d.dailyBudgetCeilingMinor,
        monthSpend: known
          ? { value: d.lastSpendMinor!, certainty: "measured", note: `since you handed it over (${d.lastSpendMonth})` }
          : { value: null, certainty: "unknown", note: "Not read from Meta yet this month." },
        keepRunningOnCancel: d.keepRunningOnCancel, consentedAt: d.consentedAt.toISOString(), lastCheckedAt: d.lastCheckedAt?.toISOString() ?? null,
      };
    });
  const allKnown = campaigns.length > 0 && campaigns.every((c) => c.monthSpend.value != null);
  const monthSpend: LabeledNumber = !campaigns.length
    ? { value: null, certainty: "unknown", note: "Ozzy's team isn't watching any campaign right now." }
    : allKnown
      ? { value: campaigns.reduce((t, c) => t + (c.monthSpend.value ?? 0), 0), certainty: "measured", note: "the watched campaigns, since you handed them over" }
      : { value: null, certainty: "unknown", note: "At least one campaign's spend hasn't been read from Meta yet this month." };
  const m = i.mandate;
  return {
    currency: m.currency, monthlyLimitMinor: m.monthlyLimitMinor, mandateStatus: m.status, mandateState: m.state, stateReason: m.stateReason,
    approvedText: m.authorizationText, approvedAt: m.authorizedAt.toISOString(), termsVersion: m.termsVersion, campaigns, monthSpend, todaySpend: TODAY_UNKNOWN,
  };
}

/** One honest line for the top of the panel. */
export function watchHeadline(w: Pick<OzzyWatchView, "campaigns" | "mandateStatus">): string {
  if (w.mandateStatus === "paused") return "Ozzy's team is paused. It isn't changing anything on your campaigns.";
  const watching = w.campaigns.filter((c) => c.status === "active").length;
  const stopping = w.campaigns.length - watching;
  if (!watching && !stopping) return "Ozzy's team isn't watching any of your campaigns right now.";
  if (!watching) return `Stopping: the team pauses ${stopping === 1 ? "this campaign" : `these ${stopping} campaigns`} on Meta, then lets go.`;
  return `Ozzy's team is watching ${watching === 1 ? "1 campaign" : `${watching} campaigns`} for you.`;
}
