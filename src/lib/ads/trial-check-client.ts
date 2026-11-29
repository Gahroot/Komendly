// Browser helper, no UI imports: the cold-traffic landing form uses it without pulling in the dialog.

export type PreSignupReason = "domain_used" | "device_used" | "ip_used" | null;

/** Notes shown before sign-up (domain_used opens TrialUsedDialog instead). ip_used is soft: a confirmed email can unlock it. */
export const PRE_SIGNUP_NOTES: Record<"device_used" | "ip_used", string> = {
  device_used: "This device already got a free ad pack. You can still sign up and pick a plan.",
  ip_used: "Your network already got its free packs this month. Sign up and confirm your email to unlock yours.",
};

/**
 * Ask the server whether this website already used its free pack (`used`) and whether this device or network
 * would block a new account (`reason`). Fails open (false / null) on any error or after 2.5 s.
 */
export async function checkTrialDomain(url: string): Promise<{ used: boolean; domain: string | null; reason: PreSignupReason }> {
  try {
    const res = await fetch("/api/ads/trial-check", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url }),
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return { used: false, domain: null, reason: null };
    const d = (await res.json()) as { used?: boolean; domain?: string | null; reason?: unknown };
    const reason = d.reason === "domain_used" || d.reason === "device_used" || d.reason === "ip_used" ? d.reason : null;
    return { used: d.used === true, domain: d.domain ?? null, reason };
  } catch {
    return { used: false, domain: null, reason: null };
  }
}
