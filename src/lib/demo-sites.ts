// Demo business sites: invented businesses (public/demo-sites/<slug>/index.html) that the /examples ads are made from.
// Each is served at https://<slug>.komendly.com/ (its own domain, so it gets its own brand profile) and at /demo-sites/<slug>/.
export const DEMO_SITE_SLUGS = [
  "ridgeback-roofing",
  "saltwater-aesthetics",
  "maple-lane-dental",
  "coldfront-heating-air",
  "fernwood-yard-garden",
  "gearhouse-auto-repair",
  "brightnest-cleaning",
  "crumb-and-kettle",
  "wagtail-grooming",
] as const;

const SLUGS: ReadonlySet<string> = new Set(DEMO_SITE_SLUGS);
const indexPath = (slug: string) => `/demo-sites/${slug}/index.html`;

/** Path to rewrite a request to, or null. Pure (runs in middleware). */
export function demoSiteRewrite(host: string | null, pathname: string): string | null {
  const sub = host?.toLowerCase().split(":")[0]?.match(/^([a-z0-9-]+)\.komendly\.com$/)?.[1];
  if (sub && SLUGS.has(sub)) return pathname.startsWith("/demo-sites/") ? null : indexPath(sub);
  const m = pathname.match(/^\/demo-sites\/([a-z0-9-]+)\/?$/);
  return m?.[1] && SLUGS.has(m[1]) ? indexPath(m[1]) : null;
}
