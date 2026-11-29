// 30 days of ads (pure, deterministic): a day-by-day ad plan for one trade, starting on a given date. Ideas come from
// the hand-written trade playbooks and season dates in calendar.ts. Week 1's ads are the ones the free pack makes from
// the visitor's website. Nothing here is a statistic or a promise.
import { PLAYBOOKS, SEASONS, type Playbook, type SeasonKey } from "../trade-playbooks-data";
import { eventDates } from "./calendar";

export type PlanKind = "offer" | "proof" | "service" | "hook" | "season" | "story" | "review";
export interface PlanDay { day: number; date: string; week: number; kind: PlanKind; title: string; idea: string; format: string; freeWeek: boolean }

export const PLAN_KIND_LABEL: Record<PlanKind, string> = {
  offer: "Offer ad", proof: "Trust ad", service: "Service ad", hook: "Question ad", season: "Season ad", story: "Story ad", review: "Check and keep",
};
const CYCLE: readonly PlanKind[] = ["offer", "proof", "service", "hook", "season", "story", "review"];

const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86400000);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Weather season for a month (1-12), US. */
export function seasonOf(month: number): Extract<SeasonKey, "winter" | "spring" | "summer" | "fall"> {
  if (month === 12 || month <= 2) return "winter";
  if (month <= 5) return "spring";
  if (month <= 8) return "summer";
  return "fall";
}

/** Dated moments whose "start ads" day falls inside the 30 days (this year and next, for December starts). */
export function eventsInWindow(start: Date, days = 30): Array<{ key: SeasonKey; startAds: Date; date: Date }> {
  const end = addDays(start, days - 1);
  const y = start.getUTCFullYear();
  return [...eventDates(y), ...eventDates(y + 1)]
    .map((e) => ({ key: e.key, date: e.date, startAds: addDays(e.date, -e.lead) }))
    .filter((e) => !["spring", "summer", "fall", "winter"].includes(e.key) && e.startAds >= start && e.startAds <= end);
}

export function parseStart(dateIso: string | undefined, now: Date = new Date()): Date {
  const m = dateIso?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const d = m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return Number.isNaN(d.getTime()) ? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) : d;
}

function ideaFor(kind: PlanKind, p: Playbook, n: number, seasonKey: SeasonKey): { title: string; idea: string; format: string } {
  const pick = <T,>(xs: readonly T[]) => xs[n % xs.length]!;
  const svc = pick(p.services);
  switch (kind) {
    case "offer": return { title: `Offer: ${pick(p.offers)}`, idea: `Lead with ${pick(p.offers)}. Put an end date on it and say how to claim it.`, format: "Square image, one big line of text" };
    case "proof": return { title: `Show ${pick(p.proof)}`, idea: `Trust sells ${p.term} jobs. Show ${pick(p.proof)} next to your logo.`, format: "Photo or review card" };
    case "service": return { title: `Spotlight: ${svc}`, idea: `One ad, one job: ${svc}. Say who it is for and what happens next.`, format: "Portrait 4:5 photo" };
    case "hook": return { title: "Ask a question", idea: `Open with: "${pick(p.hooks)}" Then give one clear next step.`, format: "Square image with the question on it" };
    case "season": {
      const tip = p.seasonal[seasonKey];
      const s = SEASONS.find((x) => x.key === seasonKey);
      return { title: `${s?.name ?? cap(seasonKey)} ad`, idea: tip ?? `Tie ${svc} to the ${s?.name.toLowerCase() ?? seasonKey}. ${s?.timing ?? ""}`.trim(), format: "Square or Story" };
    }
    case "story": return { title: "Story ad, behind the scenes", idea: `Film 10 seconds of ${svc} in action. Keep text out of the top and bottom of the 9:16 frame.`, format: "Story 9:16" };
    case "review": return { title: "Check your ads", idea: "Look at cost per lead or call for each ad. Keep the best two running. Pause the rest.", format: "No new ad" };
  }
}

/** 30 days of ads for a trade from `start`. Dated events (Black Friday, Mother's Day...) take the day ads should start. */
export function build30DayPlan(tradeSlug: string, start: Date): PlanDay[] {
  const p = PLAYBOOKS.find((x) => x.slug === tradeSlug);
  if (!p) return [];
  const season = seasonOf(start.getUTCMonth() + 1);
  const events = new Map(eventsInWindow(start).map((e) => [iso(e.startAds), e]));
  return Array.from({ length: 30 }, (_, i) => {
    const date = addDays(start, i);
    const kind = CYCLE[i % 7]!;
    const ev = events.get(iso(date));
    const week = Math.floor(i / 7) + 1;
    const base = { day: i + 1, date: iso(date), week, freeWeek: week === 1 };
    if (ev && kind !== "review") {
      const s = SEASONS.find((x) => x.key === ev.key)!;
      return { ...base, kind: "season" as const, title: `Start your ${s.name} ads`, idea: p.seasonal[ev.key] ?? `${s.name} is ${iso(ev.date)}. ${s.timing}`, format: "Square and Story" };
    }
    return { ...base, kind, ...ideaFor(kind, p, Math.floor(i / 7), season) };
  });
}

const csvCell = (s: string | number) => `"${String(s).replace(/"/g, '""')}"`;
export function planCsv(plan: PlanDay[]): string {
  return ["Day,Date,Type,Ad,Idea,Format", ...plan.map((d) => [d.day, d.date, PLAN_KIND_LABEL[d.kind], d.title, d.idea, d.format].map(csvCell).join(","))].join("\r\n") + "\r\n";
}
