// The activity feed: what you and Ozzy did, one sentence a row. Pure and client-safe. Rows are MarketingAction lines (summary is already
// plain words); this only picks which to show, who did it, and an icon and tone for the tile.
export type FeedIcon = "pause" | "play" | "gauge" | "rocket" | "image" | "alert" | "plug" | "user" | "hand" | "x" | "undo" | "mail";
export type FeedTone = "good" | "neutral" | "warn" | "bad";

export interface FeedAction { id: string; kind: string; summary: string; outcome: string; createdAt: string }
export interface FeedItem { id: string; actor: "You" | "Ozzy"; text: string; icon: FeedIcon; tone: FeedTone; at: string }

/** Only lines an owner cares about. Anything else the engine records (metrics reads, steering, drop requests) stays out of the feed. */
const SHOWN: Record<string, { icon: FeedIcon; tone: FeedTone }> = {
  owner_paused: { icon: "pause", tone: "neutral" },
  owner_resumed: { icon: "play", tone: "good" },
  ad_paused: { icon: "pause", tone: "neutral" },
  service_paused: { icon: "pause", tone: "neutral" },
  capped: { icon: "gauge", tone: "warn" },
  uncapped: { icon: "play", tone: "good" },
  limit_changed: { icon: "gauge", tone: "neutral" },
  budget_set: { icon: "gauge", tone: "neutral" },
  spend_cap_set: { icon: "gauge", tone: "neutral" },
  campaign_launched: { icon: "rocket", tone: "good" },
  ads_added: { icon: "image", tone: "good" },
  lead_form_created: { icon: "image", tone: "neutral" },
  ad_rejected: { icon: "alert", tone: "bad" },
  blocked: { icon: "alert", tone: "bad" },
  needs_reconnect: { icon: "plug", tone: "warn" },
  lead_received: { icon: "user", tone: "good" },
  inquiry_received: { icon: "user", tone: "good" },
  approval_requested: { icon: "hand", tone: "warn" },
  approval_declined: { icon: "x", tone: "neutral" },
  approval_undone: { icon: "undo", tone: "neutral" },
  report_sent: { icon: "mail", tone: "neutral" },
};

export const SHOWN_KINDS: string[] = Object.keys(SHOWN);

export function isShownKind(kind: string): boolean {
  return kind in SHOWN;
}

/** "Paused the ad" -> "paused the ad", but "ASAP" and "Facebook" keep their capitals. */
function lowerFirst(s: string): string {
  return s.length > 1 && /[A-Z]/.test(s[0]!) && /[a-z]/.test(s[1]!) && !/^(Facebook|Instagram|Meta)\b/.test(s) ? s[0]!.toLowerCase() + s.slice(1) : s;
}

/** "Paused the ad" reads after "Ozzy"; "Facebook needs to be reconnected" does not. */
const VERB_LED = /^(?:[A-Za-z]+ed|put|set|sent|made|ran|got|built|began|kept|left)\b/i;

export function feedItem(a: FeedAction): FeedItem | null {
  const k = SHOWN[a.kind];
  if (!k) return null;
  const m = /^(You|Ozzy)\s+([\s\S]+)$/.exec(a.summary.trim());
  const actor: "You" | "Ozzy" = m?.[1] === "You" ? "You" : "Ozzy";
  const rest = (m ? m[2]! : a.summary.trim());
  // No "You"/"Ozzy" in the line and it isn't a verb phrase: say it plainly instead of "Ozzy Facebook needs to be reconnected."
  const text = m ? rest : VERB_LED.test(rest) ? lowerFirst(rest) : `flagged: ${rest}`;
  const failed = a.outcome === "failed";
  return { id: a.id, actor, text: failed && !/didn.?t work|failed/i.test(text) ? `${text.replace(/\.$/, "")}, but it didn't work.` : text, icon: k.icon, tone: failed ? "bad" : k.tone, at: a.createdAt };
}

export function feedItems(actions: FeedAction[]): FeedItem[] {
  return actions.flatMap((a) => feedItem(a) ?? []);
}
