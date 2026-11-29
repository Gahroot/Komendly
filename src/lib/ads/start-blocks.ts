// /ads/start: which refused starts the user can clear on the spot, without a plan. Pure (browser-safe).

/** A disposable email (switch to a permanent one), or a shared network that a confirmed email unlocks (run-start.ts). */
export function selfServeBlock(err: { code: string; data?: Record<string, unknown> } | null): "change_email" | "verify_email" | null {
  if (!err) return null;
  if (err.code === "disposable_email") return "change_email";
  if (err.code === "ip_used" && err.data?.unlock === "verify_email") return "verify_email";
  return null;
}
