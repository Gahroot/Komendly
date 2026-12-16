// "Next best action": one clear next step per customer state. Pure; no promises of results.
// Growth Autopilot (we set up and run Meta ads) is paused for new buyers (1 Dec 2026, AUTOPILOT_ON_SALE false): while
// paused, a customer without a Meta connection is on a do-it-yourself plan, so the steps say "post them yourself".
import { AUTOPILOT_ON_SALE } from "../ads/billing-config";

export interface CustomerState {
  paid: boolean;
  trialUsed?: boolean;
  /** Newest pack: its status ("extracting" | "awaiting_confirm" | "queued" | "generating" | "completed" | "partial" | "failed" ...). null = no pack yet. */
  runStatus?: string | null;
  readyAds?: number;
  downloaded?: boolean;
  /** Pack sent to a client and still waiting for a reply. */
  approvalPending?: boolean;
  changesRequested?: boolean;
  metaConnected?: boolean;
  adsLive?: boolean;
  credits?: number;
  /** Cost of a normal weekly drop, to tell "low" from "enough". */
  dropCost?: number;
  daysSinceLastPack?: number | null;
  /** Newest pack's id when it is finished (completed/partial). Links go to this pack; without it they fall back to /ads/app. */
  finishedRunId?: string | null;
  /** Newest pack's id when it failed: lets retry_pack link straight to the failed run's retry/describe screen. */
  failedRunId?: string | null;
  /** Pre-known website URL when no run exists yet (e.g. an agency client brand without a first pack). */
  startUrl?: string | null;
  /** Something shows the person actually posted: an ad went live from Komendly, or they answered the check-in "I posted them". */
  posted?: boolean;
  /** Workspace plan includes Growth Autopilot (done-for-you AI Marketing Team). */
  hasTeam?: boolean;
  /** Owner already authorized an active MarketingMandate on /ads/team. */
  teamAuthorized?: boolean;
}

export interface NextAction { id: string; title: string; body: string; cta: string; href: string }

const A = (id: string, title: string, body: string, cta: string, href: string): NextAction => ({ id, title, body, cta, href });

/** A spot on the newest finished pack: "#pack-ads" = the ads to choose from, "#launch-guide" = how to post them, "#publish-meta" = self-serve Meta dialog. */
function packLink(s: CustomerState, hash: "pack-ads" | "launch-guide" | "publish-meta"): string {
  return s.finishedRunId ? `/ads/runs/${s.finishedRunId}#${hash}` : "/ads/app";
}

/**
 * After a week with no new pack. Someone who downloaded ads but has nothing saying they posted them is shown the posting guide
 * first: "Time for fresh ads" would tell a person who never posted to buy more. "Make this week's" only when a post is on record.
 */
function freshOrGuide(s: CustomerState): NextAction {
  if (s.posted || s.adsLive) return A("fresh_drop", "Posted your last ads? Make this week's", "Ozzy can make a new set from your website. New ads are a good thing to try after a week.", "Make this week's ads", "/ads/app#studio-url");
  return A("post_ads", "Post your ads", "Download your favourites and post them on Facebook and Instagram. The guide walks you through it.", "Show me how", packLink(s, "launch-guide"));
}

/** The one card at the top of the signed-in home: for a finished newest pack only, no feature flag. Null = nothing to say (no pack, or Ozzy is still working). */
export function homeNextStep(s: CustomerState): NextAction | null {
  if (!s.finishedRunId || (s.readyAds ?? 0) < 1) return null;
  if (s.hasTeam) {
    if (!s.metaConnected) return A("connect_meta", "Connect Meta so Ozzy's team can launch", "Authorize your Meta ad account and Page on your team page. Nothing spends until you set a monthly limit.", "Connect Meta", "/ads/team");
    if (!s.teamAuthorized && !s.adsLive) return A("go_live", "Set your monthly limit to launch", "Pick the most you want to spend in a month and your service area. The team launches your campaign from there.", "Set up team", "/ads/team");
    if (s.adsLive) return A("see_running", "See how your ads are doing", "Check spend, leads, and any pause recommendations from Ozzy.", "Running ads", "/ads/running");
    return A("team_status", "Your team is getting your ads live", "Check setup progress, monthly limit, and target areas any time on your team page.", "Open team page", "/ads/team");
  }
  if (!s.downloaded) return A("choose_ads", "Your ads are ready", "Pick the ones you like and download them. They're yours to use.", "Choose your ads", packLink(s, "pack-ads"));
  if ((s.daysSinceLastPack ?? 0) >= 7 && s.posted) return freshOrGuide(s);
  return A("post_ads", "Post them: here's how", "You've downloaded your ads. The guide shows how to post them on Facebook and Instagram, one step at a time.", "Show me how", packLink(s, "launch-guide"));
}

/** Priority order matters: the first rule that fits wins, so there is exactly one step. */
export function nextBestAction(s: CustomerState): NextAction {
  const run = s.runStatus ?? null;
  if (!run) {
    const href = s.startUrl ? `/ads/start?${new URLSearchParams({ url: s.startUrl, goal: "auto" }).toString()}` : "/ads/app#studio-url";
    return A("make_first_pack", "Make your first ad pack", "Paste your website and Ozzy writes the ads from it.", "Make my ads", href);
  }
  if (run === "failed") return A("retry_pack", "That pack didn't finish", "Nothing was lost. Try again with the same website; if it fails twice, write to us and we'll fix it.", "Try again", s.failedRunId ? `/ads/runs/${s.failedRunId}` : "/ads/app#studio-url");
  if (["extracting", "awaiting_confirm", "queued", "generating"].includes(run)) {
    return run === "awaiting_confirm"
      ? A("confirm_pack", "Check your business details", "Make sure the offer and area are right, then confirm. Ozzy starts as soon as you do.", "Review and confirm", "/ads/app")
      : A("wait_pack", "Your ads are being made", "You can close this page. We'll show them here when they're ready.", "See progress", "/ads/app");
  }
  if (s.changesRequested) return A("apply_changes", "Your client asked for changes", "Read their note and ask Ozzy for a new version.", "See the note", "/ads/app");
  if (s.approvalPending) return A("await_approval", "Waiting for your client to approve", "They have the link. A gentle nudge usually does it.", "Open the pack", "/ads/app");
  if (!s.paid) {
    return s.downloaded
      ? A("unlock_more", "Want ads like these every week?", "Pick a plan and Ozzy makes a fresh set each Monday, ready for Meta.", "See plans", "/ads/pricing")
      : A("download_first", "Download the ads you like", "Pick your favourites and download them. They're yours to use.", "Choose my ads", packLink(s, "pack-ads"));
  }
  const teamPath = s.hasTeam === false ? false : AUTOPILOT_ON_SALE || !!s.metaConnected;
  if (!s.downloaded && (s.readyAds ?? 0) > 0 && !s.adsLive) return A("use_ads", "Pick the ads you'll use", teamPath || !!s.metaConnected ? "Download your favourites, or send them straight to Meta." : "Download your favourites and post them on Facebook and Instagram.", "Choose my ads", packLink(s, "pack-ads"));
  if (s.hasTeam === false) {
    if (s.metaConnected && !s.adsLive) return A("go_live", "Put your finished ads in Meta", "Pick the ads you want and set a daily budget. Nothing spends until you confirm.", "Publish to Meta", packLink(s, "publish-meta"));
    if (s.dropCost != null && s.credits != null && s.credits < s.dropCost) return A("top_up", "You're low on credits for next week's ads", "Top up so the Monday drop isn't skipped.", "See credits", "/ads/billing");
    if ((s.daysSinceLastPack ?? 0) >= 7) return freshOrGuide(s);
    if (s.adsLive) return A("review_results", "Check how your ads are doing", "See what Meta measured this week and which ads to keep.", "See running ads", "/ads/running");
    return A("post_ads", "Post this week's ads", "Download your favourites and post them on Facebook and Instagram. The guide walks you through it.", "Open the guide", packLink(s, "launch-guide"));
  }
  if (!teamPath) {
    if (s.dropCost != null && s.credits != null && s.credits < s.dropCost) return A("top_up", "You're low on credits for next week's ads", "Top up so the Monday drop isn't skipped.", "See credits", "/ads/billing");
    if ((s.daysSinceLastPack ?? 0) >= 7) return freshOrGuide(s);
    return A("post_ads", "Post this week's ads", "Download your favourites and post them on Facebook and Instagram. The guide walks you through it.", "Open the guide", packLink(s, "launch-guide"));
  }
  if (!s.metaConnected) return A("connect_meta", "Connect Meta to put your ads live", "Authorize your Meta ad account and Page on your team page. Nothing spends until you set a monthly limit.", "Connect Meta", "/ads/team");
  if (!s.adsLive) return A("go_live", "Choose your budget and go live", "Set a monthly limit you're comfortable with on your team page before anything spends.", "Set it up", "/ads/team");
  if (s.dropCost != null && s.credits != null && s.credits < s.dropCost) return A("top_up", "You're low on credits for next week's ads", "Top up so the Monday drop isn't skipped.", "See credits", "/ads/billing");
  if ((s.daysSinceLastPack ?? 0) >= 7) return freshOrGuide(s);
  return A("review_results", "Check how your ads are doing", "See what Meta measured this week and which ads to keep.", "See results", "/ads/team");
}
