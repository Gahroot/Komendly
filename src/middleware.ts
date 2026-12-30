import { NextRequest, NextResponse } from "next/server";
import { FBC_COOKIE, FIRST_TOUCH_COOKIE, FIRST_TOUCH_MAX_AGE, LAST_TOUCH_COOKIE, firstTouchFromUrl, serializeFirstTouch } from "@/lib/analytics/first-touch";
import { ROUTE_HEADER, isRefusedForApiKey, parseBearer } from "@/lib/agent-keys/policy";
import { assistantTouchUrl } from "@/lib/oauth/assistant-touch";
import { demoSiteRewrite } from "@/lib/demo-sites";
import { VISITOR_COOKIE } from "@/lib/offer-intel/cookie";
import { ANON_ID_COOKIE, EXP_COOKIE, EXP_COOKIE_MAX_AGE, applyOverride, completeAssignments, parseAssignments, serializeAssignments } from "@/lib/analytics/experiments";

/** Give every page visitor a stable anon id + A/B assignments, visible to this same request's server render. */
function withExperiments(request: NextRequest): NextResponse {
  const { pathname, searchParams } = request.nextUrl;
  if (pathname.startsWith("/api/")) return NextResponse.next();
  let anonId = request.cookies.get(ANON_ID_COOKIE)?.value;
  const isNew = !anonId;
  anonId ??= crypto.randomUUID();
  const before = request.cookies.get(EXP_COOKIE)?.value;
  const assignments = applyOverride(completeAssignments(anonId, parseAssignments(before)), searchParams.get("exp"));
  const serialized = serializeAssignments(assignments);
  // First-touch attribution (e.g. a blog CTA's UTM params): recorded once, read at ads sign-up.
  // Last touch is overwritten by every attributed visit (UTM, fbclid or external referrer); first touch only once.
  // The OAuth consent page counts as an ai_assistant touch (ChatGPT/Claude opened it), so the sign-up after it is traced.
  const touch = firstTouchFromUrl(assistantTouchUrl(request.nextUrl), new Date(), request.headers.get("referer"));
  const firstTouch = request.cookies.has(FIRST_TOUCH_COOKIE) ? null : touch;
  if (!isNew && serialized === before && !touch && request.cookies.has(VISITOR_COOKIE)) return NextResponse.next();
  request.cookies.set(ANON_ID_COOKIE, anonId);
  // Offer experiments: a readable first-party visitor id (same value as the anon id) so client code can post exposures.
  request.cookies.set(VISITOR_COOKIE, anonId);
  request.cookies.set(EXP_COOKIE, serialized);
  const res = NextResponse.next({ request: { headers: request.headers } });
  const opts = { path: "/", maxAge: EXP_COOKIE_MAX_AGE, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production" };
  res.cookies.set(ANON_ID_COOKIE, anonId, { ...opts, httpOnly: true });
  res.cookies.set(VISITOR_COOKIE, anonId, opts);
  res.cookies.set(EXP_COOKIE, serialized, opts);
  if (firstTouch) res.cookies.set(FIRST_TOUCH_COOKIE, serializeFirstTouch(firstTouch), { ...opts, maxAge: FIRST_TOUCH_MAX_AGE, httpOnly: true });
  if (touch) res.cookies.set(LAST_TOUCH_COOKIE, serializeFirstTouch(touch), { ...opts, maxAge: FIRST_TOUCH_MAX_AGE, httpOnly: true });
  // Meta click cookie: the pixel sets it too, but only after JS loads; set it server-side so CAPI sees it on sign-up.
  if (touch?.fbc && !request.cookies.has(FBC_COOKIE)) res.cookies.set(FBC_COOKIE, touch.fbc, { ...opts, maxAge: FIRST_TOUCH_MAX_AGE });
  return res;
}

// Routes that don't require authentication
const publicRoutes = ["/", "/testimonials", "/login", "/register", "/pricing", "/ads/pricing", "/robots.txt", "/sitemap.xml", "/llms.txt", "/llms-full.txt", "/grow"]; // /grow: service-business landing (owner growth service)

// Routes that start with these prefixes are public
const publicPrefixes = [
  "/api/experiments",      // Offer experiments: assign + exposure/conversion events (cookie kmd_vid, flag sys_offer_intel)
  "/ad-examples/feed.xml", // Public RSS of indexable, dated trade examples
  "/blog",                 // Blog pages, hubs and /blog/feed.xml (RSS)
  "/lp/",                  // Done-for-you clients' own landing pages (their brand) + their lead form below
  "/api/lp/",
  "/done-for-you",         // Nolan's done-for-you service (unlisted page) + its contact form below
  "/api/done-for-you",
  "/check-my-ads",         // Ozzy's ad check: six questions, an answer, then the free ads (flag sys_ozzy_check; preview links before launch)
  "/api/check-my-ads",
  "/giveaway",             // Giveaway page + Official Rules (entries go through the free-pack sign-up; src/lib/ads/giveaway-config.ts)
  "/api/auth/",
  "/api/stripe/webhooks",  // Stripe webhooks must be public
  "/api/stripe/checkout",  // Checkout API for unauthenticated users
  "/checkout/",            // Checkout pages
  "/api/ads/auth/",        // Website2ads sign-up / login / forgot + reset password (rate-limited; reset checks a signed one-hour token)
  "/ads/forgot-password",  // Password reset pages (signed-out people): request a link, then choose a new password
  "/ads/reset-password",
  "/api/ads/device",
  "/api/ads/trial-check",  // Pre-sign-up "website already had its free pack?" check (rate-limited)
  "/api/ads/pricing-event", // Pricing page view / plan click beacon (anonymous too, rate-limited)
  "/api/ads/landed",       // Anonymous landing beacon (visit_landed, deduped per visitor per day)       // First-party device cookie (pre-auth abuse fingerprint)
  "/api/ads/email-img/",   // Signed (HMAC, ~30 days) ad thumbnails in lifecycle emails
  "/api/ads/email-unsubscribe", // Signed one-click unsubscribe from lifecycle emails
  "/api/ads/inbound/",     // Owner growth inbound inquiries: per-workspace HMAC URL checked in-route (src/lib/owner-growth/server.ts)
  "/api/follow-up/opt-out", // Signed one-click opt-out for buyers emailed by Ozzy follow-up (merchant stores)
  "/api/ads/email-reason", // Signed "why not" answers from the early fresh-ad email (GET shows buttons, POST records)
  "/api/ads/proof-checkin", // Signed "How did your ads do?" one-tap answers (GET shows buttons, POST records + sets an HttpOnly cookie)
  "/api/ads/proof-upload", // Cookie from that tap: a one-time address for one short phone video
  "/api/ads/proof-submit", // Cookie from that tap: the "tell me more" form
  "/api/ads/proof-decide", // Signed founder approve / don't-publish link from Monday's email
  "/api/ads/proof-video", // Live customer videos (redirect to short-lived storage links; only approved ones answer)
  "/ads/save/",            // One pack's downloads by signed link: people leaving Facebook's in-app browser aren't signed in
  "/api/ads/save/",
  "/ads/share", // The "tell me more" page (cookie from the check-in tap, no login)
  "/api/ads/email-click/", // Signed click-tracking redirect in lifecycle emails (app-relative paths only)
  "/api/inbound/",         // Resend inbound email webhook (Svix-signed)
  "/api/outbound/",       // Cold outbound claim-link redirect + one-click unsubscribe (token-checked)
  "/g/",                   // Kly short claim link (same as /api/outbound/c/)
  "/u/",                   // Kly short unsubscribe link (same as /api/outbound/unsubscribe)
  "/api/ads/gift-public/", // Gift pack page beacon + token-checked ad images (public /gift/<token>)
  "/api/reels/",          // Ozzy reels: public video redirect for Meta to pull; queue route checks its own bearer token
  "/api/intent/",         // Media Master agent: intent opportunity queue; the route checks its own bearer token (INTENT_AGENT_TOKEN)
  "/api/ad-of-the-week/",  // Public images of consented ads only (Ad of the week, /ad-examples)
  "/api/ads-billing/webhook", // Stripe webhook for ads billing (signature-verified)
  "/api/webhooks/",        // FAL + video-status callbacks: HMAC-verified in-route, fail closed (503) when the secret is unset
  "/api/ops/status",       // Public maintenance-flag read for the banner (boolean only)
  "/api/meta-webhooks/",   // Meta leadgen webhook (X-Hub-Signature-256 verified; GET verify-token handshake)
  "/api/cron/",            // Vercel Cron jobs (Bearer CRON_SECRET checked in each route)
  "/results",              // Public customer results (consented, measured only; noindex while empty)
  "/api/proof/",           // Case-study consent links (signed token, confirm page + POST)
  "/api/winback/go",       // Win-back: signed, expiring links (update card portal, churn reason, come-back checkout)
  "/api/recovery/resume",  // Abandoned-checkout recovery: signed, expiring resume-checkout link (token-bound to user + item)
  "/s/",                   // Ozzy Studio public share pages (/s/<token>)
  "/m/",                   // "Made with Komendly" mark short link (/m/<code>, viral_branding)
  "/api/studio/share/",    // Public share data (token-checked)
  "/api/studio/live/",     // Live preview files for the sandboxed player (per-version capability token; the entry needs a session)
  "/studio/invite/",       // Ozzy Studio invite landing ("2 free videos")
  "/api/studio/invite/",   // Invite accept: sets the invite cookie, redirects to sign-up
  "/api/mcp",              // Hosted Ozzy MCP server: authenticates its own OAuth token or API key
  "/.well-known/oauth-",   // OAuth discovery metadata (RFC 9728 / RFC 8414) for MCP clients
  "/.well-known/openid-configuration",
  "/.well-known/mcp",      // MCP server card (/.well-known/mcp/server-card.json, /.well-known/mcp.json) for directories
  "/.well-known/openai-apps-challenge", // ChatGPT plugin domain verification (token from OPENAI_APPS_CHALLENGE)
  "/api/oauth/",           // OAuth register/token/revoke (client-authenticated) + consent POST (session + signed form)
  "/oauth/",               // Consent page (sends signed-out visitors to /login itself)
  "/embed/",               // Embeddable free tools (iframe-able, public)
  "/compare",              // Komendly vs <competitor> and /alternatives pages, ad copy library and ad inspiration (public SEO pages)
  "/alternatives/",
  "/ad-copy-library",
  "/ad-inspiration",
  "/reports/",             // Public data reports (aggregate, anonymous; ISR daily) + their CSV downloads
  "/api/ad-check",         // Meta Ad Check (no sign-up): queue + poll by unguessable token (rate-limited, daily cap, kill switch sys_ad_check)
  "/api/tools/animated-video-ad", // Free animated video ad tool (no sign-up): site + cap + queue check only, queues nothing (rate-limited, STUDIO_TOOL_DAILY_CAP)
  "/api/tools/review-video", // Free /tools/review-video-ad (no sign-up): start + token-checked poll/preview; download checks the session itself (sys_review_video_tool, 2/IP/day, 1/domain, daily cap)
  "/api/ad-teardown",      // Competitor ad teardown (no sign-up): queue + poll by unguessable token (3/IP/day, daily cap, kill switch sys_ad_check)
  "/api/meta-ads-audit",   // Meta ads audit (no sign-up): queue + poll by unguessable token (3/IP/day, kill switch sys_ad_check)
  "/api/ad-score",         // Ad score + one AI rewrite (no sign-up; 3/IP/day, kill switch sys_free_tools)
  "/api/free-audit",      // Free account audit (no sign-up): request + token-polled report (rate-limited, kill switch sys_free_audit)
  "/free-audit",           // Free account audit form + token report page (private link, noindex)
  "/api/free-tools",       // Free /tools (no sign-up): AI job queue + poll + usage beacon (rate-limited, daily cap, kill switch sys_free_tools)
  "/api/free-tools/brand-preview", // /tools generator pages: website -> brand colors, logo, 3 ad drafts (no sign-up; per-IP + AI rate limits, sys_free_tools)
  "/shopify",              // Embedded Shopify admin app (App Bridge session token, no cookies; sys_shopify)
  "/api/shopify/",         // Shopify app API (session-token auth), HMAC-verified webhooks, health, signed open link
  "/api/integrations/calcom/webhook/", // Cal.com bookings: per-workspace X-Cal-Signature-256 HMAC checked in-route
  "/api/integrations/quickbooks/", // QuickBooks Online: OAuth authorize/callback (signed state + cookie nonce, session checked in-route), intuit-signature webhook
  "/api/integrations/jobber/", // Jobber app: OAuth authorize/callback (signed state + PKCE), HMAC-verified webhook, link (checks the session itself)
  "/api/ads/meta/connect",     // Meta OAuth connect + callback: checks requireUser()/getCookieUser() in-route so browser popups get HTML error/sign-in pages
  "/api/ads/meta/callback",
  "/api/newsletter/",     // Ozzy's Ad Report: public double opt-in sign-up (rate-limited, sys_newsletter) + signed confirm/unsubscribe links
  "/api/ad-watch/",        // Competitor ad watch: public double opt-in sign-up (rate-limited, sys_ad_watch) + signed confirm/unsubscribe links
  "/api/hub/",             // Creative hubs: public forms, votes, challenge, signed opt-out, capability images (flags creative_*; rate-limited)
  "/api/approve/",         // No-login approve / request-changes on an ad pack (signed token)
  "/makeover", "/nominate", "/rescue", "/launch-gifts", "/giveaways", "/nonprofits", "/react", "/reviews-to-ads", "/challenge", "/vote", // Creative hub pages
  "/100-businesses", "/business-of-the-day", "/seasonal", "/approve/", "/showcase", // Public progress, BOTD, seasonal releases, approve links, opt-in showcases
  "/api/testimonials/price-survey", // Van Westendorp survey: anonymous /pricing visitors answer too (rate-limited)
  "/demo-sites/",          // Static demo business sites (invented, noindex) that the /examples ads are made from
];

// Routes that require active subscription (not just authentication)
const subscriptionRequiredRoutes = ["/dashboard"];
const subscriptionRequiredApiPrefixes = [
  "/api/generate",
  "/api/videos",
  "/api/reviews",
  "/api/mirage",
];

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Demo business sites (invented, noindex): <slug>.komendly.com and /demo-sites/<slug> serve public/demo-sites/<slug>/index.html.
  const demo = demoSiteRewrite(request.headers.get("host"), pathname);
  if (demo) return NextResponse.rewrite(new URL(demo, request.url));

  // Personal API keys (agents): `Authorization: Bearer kmd_...` on /api/*. The route handler resolves the key
  // (getCurrentUser); here we refuse forbidden routes early and stamp the trusted route header it relies on.
  if (pathname.startsWith("/api/") && parseBearer(request.headers.get("authorization"))) {
    if (!request.cookies.get("session_token")?.value && isRefusedForApiKey(pathname)) {
      return NextResponse.json({ error: "API keys can't be used for this. Sign in on komendly.com instead.", code: "api_key_refused" }, { status: 403 });
    }
    const headers = new Headers(request.headers);
    headers.set(ROUTE_HEADER, `${request.method} ${pathname}`);
    return NextResponse.next({ request: { headers } });
  }

  // Check if the route is public
  const isPublicRoute = publicRoutes.includes(pathname);
  const isPublicPrefix = publicPrefixes.some((prefix) =>
    pathname.startsWith(prefix)
  );

  // A client's landing page, redirects, unsubscribes, iframes, demo sites, and CSV downloads never get visitor cookies.
  if (
    pathname.startsWith("/lp/") ||
    pathname.startsWith("/r/") ||
    pathname.startsWith("/m/") ||
    pathname.startsWith("/g/") ||
    pathname.startsWith("/u/") ||
    pathname.startsWith("/embed/") ||
    pathname.startsWith("/shopify") ||
    pathname.startsWith("/approve/") ||
    pathname.startsWith("/demo-sites/") ||
    pathname.endsWith(".csv")
  ) {
    return NextResponse.next();
  }

  // Allow public routes and prefixes
  if (isPublicRoute || isPublicPrefix) {
    return withExperiments(request);
  }

  // Check for session token
  const sessionToken = request.cookies.get("session_token")?.value;

  // Signed-out Studio visit: keep the full path + query (e.g. /studio?remix=<ad link>) through sign-in.
  if (!sessionToken && (pathname === "/studio" || pathname.startsWith("/studio/"))) {
    const loginUrl = new URL("/ads/login", request.url);
    loginUrl.searchParams.set("next", `${pathname}${request.nextUrl.search}`);
    return NextResponse.redirect(loginUrl);
  }

  // If no session token and trying to access protected route, redirect to login
  if (!sessionToken && pathname.startsWith("/dashboard")) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("redirect", pathname);
    return NextResponse.redirect(loginUrl);
  }

  // If no session token for other protected API routes, return 401
  if (!sessionToken && pathname.startsWith("/api/")) {
    return NextResponse.json(
      { error: "Authentication required" },
      { status: 401 }
    );
  }

  // For routes requiring subscription, validate subscription status
  const requiresSubscription =
    subscriptionRequiredRoutes.some((route) => pathname.startsWith(route)) ||
    subscriptionRequiredApiPrefixes.some((prefix) => pathname.startsWith(prefix));

  if (requiresSubscription && sessionToken) {
    // We need to check subscription status
    // Pass a header to indicate subscription check is needed
    // The actual check happens in the route/page to avoid DB calls in edge middleware
    const response = NextResponse.next();
    response.headers.set("x-subscription-check", "required");
    return response;
  }

  return withExperiments(request);
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - public folder files
     */
    "/((?!_next/static|_next/image|\\.well-known/ez-workbench(?:/|$)|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|avif|ico|woff|woff2|mp4|webm|js|css|json|txt|xml)$).*)",
  ],
};
