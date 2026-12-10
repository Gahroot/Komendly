// Structured blockers for assistants: map the errors the app already throws (AdsHttpError codes) to
// { blocker_type: permission | connection | plan | approval, code, message, self_service_url }. Pure.
import type { Blocker, BlockerType } from "./contracts";

export const SITE = "https://www.komendly.com";
export const SELF_SERVICE = {
  team: `${SITE}/ads/team`,
  growth: `${SITE}/ads/growth`,
  pricing: `${SITE}/pricing`,
  apiKeys: `${SITE}/dashboard/api`,
  login: `${SITE}/login`,
} as const;

interface Rule { type: BlockerType; url: string }
const rules: Record<string, Rule> = {
  // plan
  needs_plan: { type: "plan", url: SELF_SERVICE.pricing },
  no_plan: { type: "plan", url: SELF_SERVICE.pricing },
  insufficient_credits: { type: "plan", url: SELF_SERVICE.pricing },
  no_credits: { type: "plan", url: SELF_SERVICE.pricing },
  free_used: { type: "plan", url: SELF_SERVICE.pricing },
  job_limited: { type: "plan", url: SELF_SERVICE.pricing },
  // connection
  meta_not_connected: { type: "connection", url: SELF_SERVICE.team },
  meta_selection: { type: "connection", url: SELF_SERVICE.team },
  meta_unreachable: { type: "connection", url: SELF_SERVICE.team },
  needs_reconnect: { type: "connection", url: SELF_SERVICE.team },
  not_ready: { type: "connection", url: SELF_SERVICE.team },
  stripe_not_connected: { type: "connection", url: SELF_SERVICE.growth },
  // approval (the owner has to authorize or decide on the web)
  not_hired: { type: "approval", url: SELF_SERVICE.team },
  needs_authorization: { type: "approval", url: SELF_SERVICE.team },
  needs_approval: { type: "approval", url: SELF_SERVICE.growth },
  no_standing_policy: { type: "approval", url: SELF_SERVICE.growth },
  text_changed: { type: "approval", url: SELF_SERVICE.team },
  // permission
  api_key_refused: { type: "permission", url: SELF_SERVICE.team },
  owner_only: { type: "permission", url: SELF_SERVICE.team },
  workspace_forbidden: { type: "permission", url: SELF_SERVICE.apiKeys },
  workspace_unbound: { type: "permission", url: SELF_SERVICE.apiKeys },
  unauthenticated: { type: "permission", url: SELF_SERVICE.apiKeys },
  forbidden: { type: "permission", url: SELF_SERVICE.team },
  rate_limited: { type: "permission", url: SELF_SERVICE.apiKeys },
};

/** A blocker for a known code, or null (an ordinary failure the caller reports as it does today). */
export function blockerFor(code: string, message: string, base: (url: string) => string = (u) => u): Blocker | null {
  const r = rules[code];
  return r ? { blocker_type: r.type, code, message, self_service_url: base(r.url) } : null;
}

export const isKnownBlockerCode = (code: string) => code in rules;

export function planBlocker(message: string, base?: (url: string) => string): Blocker {
  return blockerFor("needs_plan", message, base)!;
}
