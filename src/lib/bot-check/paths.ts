/** Routes guarded by Vercel BotID. Client-safe. A route that calls botDetected() MUST be listed here: the browser only attaches
 * BotID's headers to these paths, and an unlisted route would see every real person as a bot. */
export const BOT_PROTECTED = [
  { path: "/api/ads/auth/signup", method: "POST" },
  { path: "/api/ads-billing/checkout", method: "POST" },
  { path: "/api/ads/save/checkout", method: "POST" },
  { path: "/api/done-for-you", method: "POST" },
  { path: "/api/check-my-ads/plan", method: "POST" },
] as const;
