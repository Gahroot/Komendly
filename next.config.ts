import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Image optimization
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "**",
      },
    ],
    // Optimize image delivery
    formats: ["image/avif", "image/webp"],
    // Responsive image sizes
    deviceSizes: [640, 750, 828, 1080, 1200, 1920, 2048, 3840],
    imageSizes: [16, 32, 48, 64, 96, 128, 256, 384],
  },
  // Compression and performance
  compress: true,
  // Optimize for production builds
  productionBrowserSourceMaps: false,
  // Enable SWR cache for API routes
  onDemandEntries: {
    maxInactiveAge: 60 * 1000,
    pagesBufferLength: 5,
  },
  // OG images read the vendored Fraunces font and Ozzy PNGs from disk at render time.
  outputFileTracingIncludes: {
    "/opengraph-image": ["./src/lib/og/fonts/**", "./public/brand/**"],
    "/twitter-image": ["./src/lib/og/fonts/**", "./public/brand/**"],
    "/blog/[slug]/card": ["./src/lib/og/fonts/**", "./public/brand/**"],
    "/gift/[token]/opengraph-image": ["./src/lib/og/fonts/**", "./public/brand/**"],
    "/api/ads/gift-public/[token]/preview": ["./src/lib/og/fonts/**", "./public/brand/**"],
    "/s/[token]/opengraph-image": ["./src/lib/og/fonts/**", "./public/brand/**"],
    "/ozzy-studio/opengraph-image": ["./src/lib/og/fonts/**", "./public/brand/**"],
    "/reports/local-service-meta-ads/opengraph-image": ["./src/lib/og/fonts/**", "./public/brand/**"],
    "/admin/ads/growth": ["./docs/growth-ecosystem/learnings.md"],
    "/admin/ads/revenue": ["./docs/revenue/learnings.md"],
  },
  // The Ads studio is the homepage; /ads (exact) is kept as a permanent alias. /ads/* routes and assets are untouched.
  async redirects() {
    return [{ source: "/ads", destination: "/", permanent: true }];
  },
  // Headers for performance and security
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          {
            key: "X-DNS-Prefetch-Control",
            value: "on",
          },
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
        ],
      },
      {
        // S-10: baseline hardening everywhere.
        source: "/:path*",
        headers: [
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=()" },
        ],
      },
      {
        // S-10: anti-clickjacking for everything except the surfaces meant to be framed (/embed/* by anyone, /shopify inside Shopify admin).
        source: "/((?!embed|shopify).*)",
        headers: [{ key: "X-Frame-Options", value: "SAMEORIGIN" }],
      },
      {
        // S-10: CSP in REPORT-ONLY mode (logs violations in the browser console, blocks nothing). Tighten script-src after reviewing real traffic.
        source: "/((?!embed|shopify).*)",
        headers: [{ key: "Content-Security-Policy-Report-Only", value: "frame-ancestors 'self'; object-src 'none'; base-uri 'self'; form-action 'self' https://checkout.stripe.com" }],
      },
      {
        // Public marketing pages only: never cache API, account or admin responses
        source: "/((?!api|ads|admin|dashboard|checkout|oauth|\\.well-known|login|register|ozzy-lab|verify-email|test-video|r/|g/|u/|m/|gift/|ad-check/|free-audit|check-my-ads|free-ads/from/|makeover/takedown|approve/|partners/apply|studio|shopify|s/|lp/|_next).+)",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=3600, stale-while-revalidate=86400",
          },
        ],
      },
      {
        // Embeddable free tools: the ONLY routes meant to be framed by other sites (no other route sets a framing header)
        source: "/embed/:tool*",
        headers: [{ key: "Content-Security-Policy", value: "frame-ancestors *" }, { key: "X-Robots-Tag", value: "noindex, follow" }],
      },
      {
        // The Ads home is personalised (session + A/B variant): never shared-cache it
        source: "/",
        headers: [{ key: "Cache-Control", value: "private, no-store" }],
      },
      {
        // Session-reading referral landing and query-driven takedown pages: never shared-cache them
        source: "/free-ads/from/:code",
        headers: [{ key: "Cache-Control", value: "private, no-store" }],
      },
      {
        source: "/makeover/takedown",
        headers: [{ key: "Cache-Control", value: "private, no-store" }, { key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
      {
        // Dynamic/private/token routes excluded from public caching above
        source: "/:area(check-my-ads|free-audit|approve|g|u|login|register|verify-email|ozzy-lab|test-video|shopify|lp)/:path*",
        headers: [{ key: "Cache-Control", value: "private, no-store" }],
      },
      {
        source: "/:area(check-my-ads|free-audit|login|register|verify-email|ozzy-lab|test-video|shopify)",
        headers: [{ key: "Cache-Control", value: "private, no-store" }],
      },
      {
        source: "/partners/apply/:path*",
        headers: [{ key: "Cache-Control", value: "private, no-store" }, { key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
      {
        source: "/partners/apply",
        headers: [{ key: "Cache-Control", value: "private, no-store" }, { key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
      {
        // Black Friday landing (time-limited offer, real deadline): short cache so the offer disappears within a minute of it.
        source: "/black-friday",
        headers: [{ key: "Cache-Control", value: "public, max-age=0, s-maxage=60, must-revalidate" }],
      },
      {
        // Done-for-you landing (time-limited New Year's offer): short cache so expired offer text clears promptly.
        source: "/done-for-you",
        headers: [{ key: "Cache-Control", value: "public, max-age=0, s-maxage=60, must-revalidate" }, { key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
      {
        source: "/:area(api|ads|admin|dashboard|checkout|studio|oauth|\\.well-known)/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store",
          },
        ],
      },
      {
        // Signed ad thumbnails in emails: long-lived and public (must come after the /api no-store rule to override it)
        source: "/api/ads/email-img/:token",
        headers: [{ key: "Cache-Control", value: "public, max-age=2592000, immutable" }],
      },
      {
        // Gift pack ad images (token-checked, immutable once ready)
        source: "/api/ads/gift-public/:token/img/:asset",
        headers: [{ key: "Cache-Control", value: "public, max-age=86400, immutable" }],
      },
      {
        // Ad of the week images (featured ads only): public, a day fresh
        source: "/api/ad-of-the-week/:adId",
        headers: [{ key: "Cache-Control", value: "public, max-age=3600, stale-while-revalidate=86400" }],
      },
      {
        // Referral share links set the kmd_ref cookie: never cache
        source: "/r/:code",
        headers: [{ key: "Cache-Control", value: "private, no-store" }, { key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
      {
        // "Made with Komendly" mark short links: per-visit tracking redirect, never cache
        source: "/m/:code",
        headers: [{ key: "Cache-Control", value: "private, no-store" }, { key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
      {
        // Meta Ad Check reports (private token link about one business): never cached, never indexed
        source: "/ad-check/:token*",
        headers: [{ key: "Cache-Control", value: "private, no-store" }, { key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
      {
        // Public gift pages: per-token, short shared cache (status changes while Ozzy is still drawing)
        source: "/gift/:token*",
        headers: [{ key: "Cache-Control", value: "public, max-age=30, s-maxage=60, stale-while-revalidate=300" }, { key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
      {
        // Public Ozzy Studio share pages: briefly cacheable (the presigned media URLs inside live ~10 min).
        source: "/s/:token*",
        headers: [{ key: "Cache-Control", value: "public, max-age=30, s-maxage=120, stale-while-revalidate=240" }, { key: "X-Robots-Tag", value: "noindex, follow" }],
      },
      {
        // Private/transactional pages: never indexed, even if linked (robots.txt also disallows the private ones)
        source: "/:area(admin|dashboard|checkout|studio|test-video|ozzy-lab|verify-email|login|register|free-audit|approve|g|u|demo-sites)/:path*",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
      {
        source: "/:area(admin|dashboard|checkout|studio|test-video|ozzy-lab|verify-email|login|register|free-audit)",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
      {
        source: "/ads/:area(app|billing|brands|runs|start|login|signup|refer|gifts|gift|partner|coach|team|agency|growth|save|next-3|pay-check|running|meta|jobber|bfcm|forgot-password|reset-password|share|showcase)/:path*",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
      {
        source: "/ads/:area(app|billing|brands|runs|start|login|signup|refer|gifts|gift|partner|coach|team|agency|growth|save|next-3|pay-check|running|meta|jobber|bfcm|forgot-password|reset-password|share|showcase)",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
      {
        source: "/api/ads/save/:path*",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
      {
        source: "/static/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
      {
        // Restrict 1-year immutable caching to hashed Next.js bundles so unhashed public scripts (e.g. komendly-embed.js) can update.
        source: "/_next/static/:path*.{js,css,woff2}",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
