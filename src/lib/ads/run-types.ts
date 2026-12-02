// JSON shapes returned by /api/ads/* (pure types; safe for client components).
import type { AdGoalValue, Awareness, Corrections, Extraction, Ratio } from "./contracts";

export type RunStatus = "extracting" | "awaiting_confirm" | "queued" | "generating" | "completed" | "partial" | "failed" | "canceled";
export type AdStatusValue = "planned" | "rendering" | "qc" | "ready" | "failed_qc" | "failed";

export interface AdAssetView {
  id: string;
  ratio: Ratio;
  mime: string;
  width: number;
  height: number;
  previewUrl: string;
  downloadUrl: string;
}

export interface AdView {
  id: string;
  index: number;
  kind: "static" | "motion";
  awareness: Awareness;
  angle: string;
  headline: string;
  body: string | null;
  cta: string | null;
  status: AdStatusValue;
  assets: AdAssetView[];
  /** Trial bonus ad (visualBrief.locked in the engine contract); absent for normal ads. */
  bonusKind?: "story" | "motion" | "fresh";
  /** Bonus ad the workspace hasn't paid for: `assets` is empty and only `lockedPreviewUrl` (blurred poster) is served. */
  locked?: boolean;
  lockedPreviewUrl?: string | null;
  /** Files were lost (e.g. expired before a payment) and the ad is being re-rendered: show "re-creating", never "no assets". */
  restoring?: boolean;
  /** Ready still ad that can be opened in the Edit panel: "live" = words/colours/layout/photo can change, "redo" = one flat picture (explainer only). Absent for motion, bonus, locked or unfinished ads. */
  editMode?: "live" | "redo";
  /** One of Ozzy's picks for this pack (the same ranking as the "my favourite" email). Absent otherwise. */
  pick?: boolean;
}

export interface RunBonusView {
  stories: number;
  videos: number;
  locked: boolean;
}

export interface RunView {
  id: string;
  url: string;
  status: RunStatus;
  isTrial: boolean;
  goal: AdGoalValue;
  resolvedGoal: AdGoalValue | null;
  ratios: Ratio[];
  staticCount: number;
  motionCount: number;
  extraction: Extraction | null;
  corrections: Corrections | null;
  logoUrl: string | null;
  brandProfileId: string | null;
  confirmDeadline: string | null;
  confirmedAt: string | null;
  firstAdAt: string | null;
  completedAt: string | null;
  createdAt: string;
  error: string | null;
  /** What kind of failure `error` describes (site = we couldn't read the website); optional for older clients. */
  errorKind?: "site" | "no_ads" | "stopped" | "other" | null;
  retriesLeft: number;
  creditsReserved: number;
  ads: AdView[];
  serverNow: string;
  /** Ready trial bonus ads; null when there are none (ADS_TRIAL_BONUS off). */
  bonus: RunBonusView | null;
  /** Ready main ads past the free pack limit (locked until the workspace pays); optional for older clients. */
  lockedAds?: number;
  /** Free main ads on an unpaid trial (3, or 6 when referred); null/undefined = no limit. */
  freeAds?: number | null;
  /** Bonus ads are still expected for this settled run: keep polling. */
  bonusPending: boolean;
  /** Ads being re-created because their files were lost; keep polling and show the re-creating notice. */
  restoring?: number;
  /** The free files were removed (older than the 35-day limit and nothing is being re-created): show "expired", not "Preparing". */
  expired?: boolean;
  /** Ads -> Ozzy Studio bridge (flag studio_bridge, default off). */
  studio?: { bridge: boolean; freeVideosLeft: number };
}

export interface RunSummary {
  id: string;
  url: string;
  status: RunStatus;
  isTrial: boolean;
  createdAt: string;
  readyCount: number;
  totalCount: number;
  /** Set for Weekly Drop runs: "Weekly Drop · Nov 17". */
  title?: string;
  /** Up to 3 preview URLs of the pack's first ready ads (only with `?thumbs=1`, newest packs only). */
  thumbs?: string[];
}

export interface WorkspaceView {
  id: string;
  name: string;
  plan: string;
  isPaid: boolean;
  trialAvailable: boolean;
  balance: number;
  emailVerified: boolean;
  email: string;
  /** Free trial statics (20 for referred workspaces, else 10). */
  trialStatic: number;
  /** Referral credits in the balance that expire, soonest first. */
  expiring: { credits: number; expiresAt: string }[];
  /** Unlimited week pass end (ISO) while running, else null. */
  unlimitedUntil?: string | null;
  /** The $9 unlock was paid (only read for an account with no plan: it says "Pack unlocked" instead of "Free plan"). */
  packUnlocked?: boolean;
  /** A $19 editor pass runs until this (ISO), else null. */
  editPassUntil?: string | null;
}

export interface BrandSummary {
  id: string;
  domain: string;
  name: string | null;
  url: string;
  colors: { hex: string; role: string }[];
  updatedAt: string;
  logoUrl: string | null;
  /** When the saved info was last read from the website (ISO), or null when we can't say honestly (never a made-up date). */
  lastReadAt: string | null;
}
