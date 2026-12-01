// Pure logic for the signed-in /ads/* chrome and the /ads/app home: nav items, account menu, pack tiles, goal words.
// No React, no server imports: client components, server pages and tests all use it.
import { TEAM_PLAN_KEYS, getPlan, planDisplayName } from "./billing-config";
import type { AdGoalValue } from "./contracts";
import type { RunStatus, RunSummary } from "./run-types";

export type AdsNavLink = { href: string; label: string };

/** What an ads customer needs, in plain words. Same hrefs as before; "Pricing" is the one upgrade path. */
export const SIGNED_IN_LINKS: readonly AdsNavLink[] = [
  { href: "/ads/app", label: "Home" },
  { href: "/ads/brands", label: "Your brands" },
  { href: "/ads/coach", label: "Ad Coach" },
  { href: "/ads/gifts", label: "Gifts" },
  { href: "/ads/pricing", label: "Pricing" },
];
export const SIGNED_OUT_LINKS: readonly AdsNavLink[] = [
  { href: "/ads/pricing", label: "Pricing" },
  { href: "/blog", label: "Blog" },
  { href: "/login", label: "Sign in" },
];

/** Page-specific links (agency "Your clients") go in just before Pricing. */
export function navLinks(signedIn: boolean, extra: readonly AdsNavLink[] = []): AdsNavLink[] {
  if (!signedIn) return [...SIGNED_OUT_LINKS];
  const at = SIGNED_IN_LINKS.length - 1;
  return [...SIGNED_IN_LINKS.slice(0, at), ...extra.filter((l) => !SIGNED_IN_LINKS.some((b) => b.href === l.href)), ...SIGNED_IN_LINKS.slice(at)];
}

/** Pages that belong to a nav item without sharing its prefix (a pack and the start screen are "Home"). */
const ALSO_ACTIVE: Record<string, readonly string[]> = { "/ads/app": ["/ads/runs", "/ads/start"] };

/** Is `href` the nav item for `pathname`? Exact, or a sub-page of it. */
export function isActiveLink(pathname: string | null | undefined, href: string): boolean {
  if (!pathname) return false;
  const under = (base: string) => pathname === base || pathname.startsWith(`${base}/`);
  return under(href) || (ALSO_ACTIVE[href] ?? []).some(under);
}

// ---- Account menu ----

export const ACCOUNT_LINKS = {
  billing: { href: "/ads/billing", label: "Plans & billing" },
  refer: { href: "/ads/refer", label: "Give 10, get 10" },
  /** There is no ads settings page: the account settings live in the dashboard. */
  settings: { href: "/dashboard/settings", label: "Settings" },
  team: { href: "/ads/team", label: "Your marketing team" },
} as const satisfies Record<string, AdsNavLink>;

/** Growth Autopilot is paused for new buyers, so its page is not in the nav; people who already have a team keep a way in (account menu only). */
export function showTeamLink(plan: string | undefined): boolean {
  return Boolean(plan) && (TEAM_PLAN_KEYS as readonly string[]).includes(plan as string);
}

/** Rows of the account menu, in order. */
export function accountMenuLinks(plan: string | undefined): AdsNavLink[] {
  return [ACCOUNT_LINKS.billing, ACCOUNT_LINKS.refer, ...(showTeamLink(plan) ? [ACCOUNT_LINKS.team] : []), ACCOUNT_LINKS.settings];
}

/** One letter for the avatar button; a neutral dot until the account has loaded. */
export function avatarInitial(email: string | null | undefined): string {
  const c = email?.trim().charAt(0);
  return c && /\S/u.test(c) ? c.toUpperCase() : "•";
}

/** Plan name in plain words ("Free", "Starter", "Ozzy Ad Department"). */
export function planLabel(plan: string, isPaid: boolean): string {
  const p = getPlan(plan);
  return isPaid && p ? planDisplayName(p) : "Free";
}

// ---- Home: pack tiles ----

export function domainOf(url: string): string {
  try {
    return new URL(url.startsWith("http") ? url : `https://${url}`).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

const DONE: ReadonlySet<RunStatus> = new Set(["completed", "partial", "failed", "canceled"]);
export const isRunSettled = (status: RunStatus): boolean => DONE.has(status);

/** Plain status for a pack tile; null when everything is simply ready (no badge needed). */
export function packStatusLabel(status: RunStatus): string | null {
  switch (status) {
    case "completed": return null;
    case "partial": return "Some ads left out";
    case "extracting": return "Reading your site";
    case "awaiting_confirm": return "Needs your OK";
    case "queued": case "generating": return "Making your ads";
    case "failed": return "Didn't finish";
    case "canceled": return "Canceled";
  }
}

/** "10 ads" when finished, "3 of 10 ads" while Ozzy is still making them. */
export function adCountLabel(run: Pick<RunSummary, "status" | "readyCount" | "totalCount">): string {
  const n = (c: number) => `${c} ${c === 1 ? "ad" : "ads"}`;
  if (isRunSettled(run.status) || run.totalCount <= run.readyCount) return n(run.readyCount);
  return `${run.readyCount} of ${n(run.totalCount)}`;
}

export function packName(run: Pick<RunSummary, "title" | "url">): string {
  return run.title ? `${run.title} · ${domainOf(run.url)}` : domainOf(run.url);
}

/** "30 Nov" (no clock time: an owner does not need it). */
export function shortDate(iso: string, locale?: string): string {
  return new Date(iso).toLocaleDateString(locale, { day: "numeric", month: "short" });
}

/** Packs shown before "Show all". */
export const HOME_PACKS_FIRST = 4;

// ---- Home: goal words (ids are the real AdGoalValue; only the labels change) ----

/** Plain labels for the goal chips on the home. "App installs" is left out: it is for app makers, not local owners. */
export const HOME_GOALS: readonly { id: AdGoalValue; label: string }[] = [
  { id: "auto", label: "Let Ozzy choose" },
  { id: "leads", label: "Get enquiries" },
  { id: "sales", label: "Get sales" },
  { id: "awareness", label: "Be seen" },
  { id: "traffic", label: "Visits to my site" },
];

export function homeGoalLabel(goal: AdGoalValue): string {
  return HOME_GOALS.find((g) => g.id === goal)?.label ?? "Let Ozzy choose";
}

// ---- Home: which sections show, in order ----

export type HomeSection = "latest" | "credits" | "weekly" | "department" | "bridge" | "more";

/**
 * The sections under the website box, top to bottom. A brand-new account (no packs, nothing paid) gets NONE: just the heading,
 * the box and one line. `weekly` is the Autopilot card: members see it first; for others it only exists while Autopilot is on sale.
 */
export function homeSections(i: { runCount: number; paid: boolean; member: boolean; hasBridge: boolean; autopilotOnSale: boolean }): HomeSection[] {
  if (i.runCount === 0 && !i.paid) return [];
  const weekly = i.member || i.autopilotOnSale;
  return [
    "latest",
    "credits",
    ...(weekly && i.member ? ["weekly" as const] : []),
    "department",
    ...(weekly && !i.member ? ["weekly" as const] : []),
    ...(i.hasBridge ? ["bridge" as const] : []),
    "more",
  ];
}
