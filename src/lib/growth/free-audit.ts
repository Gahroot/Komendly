// Free account audit (lead magnet, /free-audit). Pure TS (no Next/Prisma): input rules, report assembly, email copy.
// Hormozi $100M Leads ("lead magnet": solve a narrow, real problem fast, for free, and show the gap the paid product
// fills) + $100M Money Models (attraction offer -> the $9 unlock / $97 first month ladder). It reuses what already exists:
// the Meta ads audit (meta-ads-audit.ts, from Meta's PUBLIC Ad Library), the brand read behind the free generators
// (brand-preview) and 3 sample ad drafts. HONESTY: every section says what it is read from. We never see the visitor's
// Meta ad account (Meta App Review for ads_read is not filed), so no spend/results/CTR/ROAS number appears here, and no
// result is promised. The visitor gets ONE email (the report link) because they asked; no sequence is enrolled: the
// existing nurture runs on accounts, so the CTA leads to the free ads (sign-up), which is where it starts.
import type { MetaAdsAudit } from "./meta-ads-audit";
import type { AdDraft, SiteBrand } from "./organic/brand-preview";
import { withSystemUtm } from "./systems";

export const FREE_AUDIT_SYSTEM = "free_audit" as const;
export const FREE_AUDIT_REQUESTED = "free_audit_requested";
export const FREE_AUDIT_TOKEN_RE = /^[A-Za-z0-9_-]{20,64}$/;

export interface FreeAuditInput { website: string; facebook: string | null; email: string }
export type FreeAuditParse = { ok: true; input: FreeAuditInput } | { ok: false; error: string };

const EMAIL_RE = /^[^\s@<>"']{1,64}@[^\s@<>"']{1,190}\.[A-Za-z]{2,24}$/;
const FB_HOST_RE = /^(?:[a-z0-9-]+\.)?(?:facebook\.com|fb\.com|fb\.me)$/i;

/** Validate the form. The Facebook field accepts a Page link or an Ads Manager/ad account link (we can only read a Page). */
export function parseFreeAuditInput(raw: { website?: unknown; facebook?: unknown; email?: unknown }): FreeAuditParse {
  const str = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");
  const website = str(raw.website, 300);
  const facebook = str(raw.facebook, 300);
  const email = str(raw.email, 254).toLowerCase();
  if (!website || !/^(?:https?:\/\/)?[^\s/]+\.[A-Za-z]{2,}(?:[/?#]\S*)?$/.test(website)) return { ok: false, error: "Add your website address, like yourbusiness.com." };
  if (!EMAIL_RE.test(email)) return { ok: false, error: "Add the email we should send your report link to." };
  if (facebook) {
    let host = "";
    try { host = new URL(/^https?:\/\//i.test(facebook) ? facebook : `https://${facebook}`).hostname; } catch { /* handled below */ }
    if (!FB_HOST_RE.test(host)) return { ok: false, error: "The Facebook link should be your Page, like facebook.com/yourpage. Or leave it empty." };
  }
  return { ok: true, input: { website, facebook: facebook || null, email } };
}

/** Which link goes to the engine's Ad Library scan: the Page if they gave one, else the website (the scan finds the Page from it). */
export const auditTarget = (i: FreeAuditInput): string => i.facebook ?? i.website;

/** An ad account / Ads Manager link cannot be read; say so instead of pretending. */
export const looksLikeAdAccount = (u: string | null): boolean => Boolean(u && /business\.facebook\.com|adsmanager|act_\d+|ads\/manager/i.test(u));

/** What we could read from the homepage HTML, each line marked as seen or not seen. Never a score, never a guess at results. */
export interface SiteRead { name: string; domain: string; lines: Array<{ label: string; seen: boolean; note: string }> }
export function siteRead(brand: SiteBrand | null): SiteRead | null {
  if (!brand) return null;
  const lines: SiteRead["lines"] = [
    { label: "A clear first line", seen: brand.headings.length > 0, note: brand.headings[0] ? `Your page opens with: "${brand.headings[0].slice(0, 100)}"` : "We could not find a headline on the page we read." },
    { label: "A named offer", seen: Boolean(brand.offer), note: brand.offer ? `We found: "${brand.offer.slice(0, 100)}"` : "We did not find an offer (a price, a free thing, a percent off) in the text we read." },
    { label: "A phone number", seen: Boolean(brand.phone), note: brand.phone ? `We found ${brand.phone}.` : "We did not find a phone number on this page." },
    { label: "A logo and brand colors", seen: Boolean(brand.logoUrl) && brand.colors.length > 0, note: brand.logoUrl && brand.colors.length ? "Ozzy can pick them up for your ads." : "Ozzy could not read a logo or colors from this page; you can add them when you start." },
    { label: "A description of what you sell", seen: brand.description.length >= 40, note: brand.description.length >= 40 ? "Your page tells visitors what you do." : "We found little text describing what you do." },
  ];
  return { name: brand.name, domain: brand.domain, lines };
}

export const AUDIT_HONESTY = {
  adLibrary: "This part comes from Meta's public Ad Library: the ads your Page has live right now. We can only see ads that are live and public.",
  site: "This part is read from your homepage's code only (one page, no speed or mobile test). It shows what a stranger sees first. It is not the full Website check-up that comes with Ozzy Ad Department.",
  samples: "These 3 are quick drafts from the words on your site. They are a starting point, not what Ozzy makes for you. Your 10 free ads are fully designed in your logo and colors.",
  noAccount: "We can't see your ad spend, clicks or results: that needs you to connect Meta, which this free audit does not ask for. So no result numbers are shown.",
  adAccountLink: "You gave an ad account link. We can't read ad accounts, so we used the public Ad Library instead.",
} as const;

export interface FreeAuditReport {
  status: "pending" | "ready";
  website: string;
  facebook: string | null;
  adAccountLinkGiven: boolean;
  /** null = Ad Library scan still running / not found (see adLibraryError). */
  audit: MetaAdsAudit | null;
  adLibraryError: string | null;
  site: SiteRead | null;
  siteError: string | null;
  samples: AdDraft[];
  /** Up to three things to do first, each tied to what was actually read above. */
  nextSteps: string[];
}

export function nextSteps(audit: MetaAdsAudit | null, site: SiteRead | null): string[] {
  const out: string[] = [];
  if (audit) out.push(...audit.fixes.slice(0, 3));
  else out.push("We could not find live ads on your Page in Meta's Ad Library. Fresh ads are the first thing to make.");
  if (site) for (const l of site.lines) if (!l.seen && out.length < 4) out.push(`Your page: ${l.label.toLowerCase()} was not found. ${l.note}`);
  return out.slice(0, 4);
}

export function freeAuditCta(base: string, content: "report" | "email"): string {
  return withSystemUtm(`${base.replace(/\/$/, "")}/ads/signup?next=${encodeURIComponent("/ads/app")}`, "free_audit", { campaign: "free_audit_report", content, medium: "audit" });
}
export const freeAuditReportUrl = (base: string, token: string) => withSystemUtm(`${base.replace(/\/$/, "")}/free-audit/report/${token}`, "free_audit", { campaign: "free_audit_report", content: "email", medium: "email" });

export const FREE_AUDIT_CTA_LINE = "Want the fix, not just the list? Start with 10 free ads made from your own website, in your logo and colors. No card. If you like them, the rest of your pack is $9, and Ozzy Ad Department is $97 for your first month.";

/** The one email: a link to the report (it is built in about a minute). No promise of results; says it is the only email. */
export function buildAuditEmail(o: { base: string; token: string; website: string }): { subject: string; text: string; html: string } {
  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const url = freeAuditReportUrl(o.base, o.token);
  const subject = `Your free account audit for ${o.website.replace(/^https?:\/\//i, "").replace(/\/.*$/, "")}`;
  const text = [
    "You asked Komendly for a free account audit, so here is your report link.",
    `Your report (it can take about a minute to finish the Meta part; refresh if it says it is still working): ${url}`,
    `What is in it: your live Facebook and Instagram ads read from Meta's public Ad Library, what a stranger sees on your homepage, and 3 sample ad drafts. ${AUDIT_HONESTY.noAccount}`,
    `Next: ${freeAuditCta(o.base, "email")} (10 free ads, no card).`,
    "This is the only email this audit sends. We don't add you to a list. If you didn't ask for it, ignore it.",
    "--\nOzzy from Komendly (komendly.com)",
  ].join("\n\n");
  const html = `<!DOCTYPE html><html lang="en"><body style="margin:0;padding:24px;background:#0c0820;color:#fff1d6;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">
<div style="max-width:560px;margin:0 auto;background:#150d2e;border:1px solid #2b1556;border-radius:16px;padding:28px">
<h1 style="font-size:22px;margin:0 0 14px">${esc(subject)}</h1>
<p style="line-height:1.6">You asked Komendly for a free account audit. It can take about a minute to finish the Meta part.</p>
<p><a href="${esc(url)}" style="display:inline-block;padding:12px 22px;background:#ffcf4a;color:#2a0f10;font-weight:700;border-radius:12px;text-decoration:none">Open my audit</a></p>
<p style="line-height:1.6">Inside: your live ads read from Meta's public Ad Library, what a stranger sees on your homepage, and 3 sample ad drafts. ${esc(AUDIT_HONESTY.noAccount)}</p>
<p style="line-height:1.6"><a href="${esc(freeAuditCta(o.base, "email"))}" style="color:#ffcf4a">Start with 10 free ads from your website</a> (no card).</p>
<p style="font-size:13px;color:#c9b8e8;line-height:1.6">This is the only email this audit sends. We don't add you to a list. If you didn't ask for it, ignore it.</p>
<p style="font-size:13px;color:#c9b8e8">Ozzy from Komendly · <a href="${esc(o.base)}" style="color:#ffcf4a">komendly.com</a></p>
</div></body></html>`;
  return { subject, text, html };
}
