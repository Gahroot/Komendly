// Plain-words time for the Running ads screens. Pure and client-safe. Callers pass `now`, so a server render and the first client render agree.

/** "just now", "3 minutes ago", "2 hours ago", "yesterday", "4 days ago", then "Dec 3". Lower case, so it reads after "Asked" or "Paused". */
export function timeAgo(iso: string, now: Date): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "";
  const s = Math.max(0, Math.round((now.getTime() - t) / 1000));
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return m === 1 ? "1 minute ago" : `${m} minutes ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return h === 1 ? "1 hour ago" : `${h} hours ago`;
  const d = Math.floor(h / 24);
  if (d === 1) return "yesterday";
  if (d < 7) return `${d} days ago`;
  return new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

const dayKey = (d: Date, tz: string): string => {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
};

export type DayGroup = "Today" | "Yesterday" | "Earlier";

/** Which feed bar a moment belongs under, in the reader's time zone. */
export function dayGroup(iso: string, now: Date, tz = "UTC"): DayGroup {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Earlier";
  const k = dayKey(d, tz);
  if (k === dayKey(now, tz)) return "Today";
  if (k === dayKey(new Date(now.getTime() - 86_400_000), tz)) return "Yesterday";
  return "Earlier";
}

/** "3:55 PM" in the reader's time zone. */
export function clockTime(iso: string, tz = "UTC"): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  try {
    return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz });
  } catch {
    return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
  }
}

/** "Dec 3, 3:55 PM": for rows older than a day, where the group bar alone is too vague. */
export function dayAndTime(iso: string, tz = "UTC"): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  try {
    return `${d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: tz })}, ${clockTime(iso, tz)}`;
  } catch {
    return `${d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}, ${clockTime(iso, "UTC")}`;
  }
}
