// Free account audit, server side (kill switch sys_free_audit, default OFF; also in EMERGENCY_FLAGS). Reuses the Meta ads
// audit queue (engine adlib_scan job, kill switch sys_ad_check) and brand-preview (homepage read + 3 sample drafts).
// State = one AdsEvent row `free_audit_requested` (props.token joins it to the engine job); no schema change.
import { rateLimit } from "@/lib/ads/abuse";
import { sendAdsMail } from "@/lib/ads/mailer";
import { prisma } from "@/lib/prisma";
import { auditByToken } from "@/lib/growth/meta-ads-audit-server";
import { queueAudit } from "@/lib/growth/meta-ads-audit-server";
import { hashIp } from "@/lib/growth/free-tools-server";
import { runBrandPreview } from "@/lib/growth/organic/brand-preview-server";
import { systemEnabled } from "@/lib/growth/systems";
import { AUDIT_HONESTY, buildAuditEmail, FREE_AUDIT_REQUESTED, FREE_AUDIT_SYSTEM, FREE_AUDIT_TOKEN_RE, auditTarget, looksLikeAdAccount, nextSteps, parseFreeAuditInput, siteRead, type FreeAuditReport, type SiteRead } from "@/lib/growth/free-audit";
import type { AdDraft } from "@/lib/growth/organic/brand-preview";

export const freeAuditEnabled = () => systemEnabled(prisma, FREE_AUDIT_SYSTEM);

export type RequestResult = { ok: true; token: string } | { ok: false; status: number; error: string };

interface StoredProps { token?: string; email?: string; website?: string; facebook?: string | null; adAccountLinkGiven?: boolean; site?: SiteRead | null; siteError?: string | null; samples?: AdDraft[] }

export async function requestFreeAudit(raw: { website?: unknown; facebook?: unknown; email?: unknown }, o: { ip: string; base: string; firstTouch?: unknown }): Promise<RequestResult> {
  if (!(await freeAuditEnabled())) return { ok: false, status: 503, error: "The free audit is taking a short break. Please try again later." };
  const parsed = parseFreeAuditInput(raw);
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
  const { input } = parsed;
  if (!(await rateLimit(`free_audit_ip:${hashIp(o.ip)}`, 3, 86_400)) || !(await rateLimit(`free_audit_email:${input.email}`, 2, 86_400))) {
    return { ok: false, status: 429, error: "You've asked for a few audits today. Check your inbox for the report link, or try again tomorrow." };
  }
  // Homepage read + 3 sample drafts first (their own per-IP and global AI limits apply); a failure is shown, never hidden.
  const preview = await runBrandPreview({ tool: "ad-maker", url: input.website }, o.ip).catch(() => null);
  const brand = preview && preview.ok ? preview.brand : null;
  const samples = preview && preview.ok ? preview.drafts.slice(0, 3) : [];
  const siteError = preview && !preview.ok ? preview.error : preview ? null : "We couldn't read your website just now.";
  const queued = await queueAudit({ url: auditTarget(input) }, o.ip);
  if (!queued.ok) return { ok: false, status: queued.status, error: queued.error };
  const props: StoredProps & Record<string, unknown> = {
    system: FREE_AUDIT_SYSTEM, token: queued.token, email: input.email, website: input.website, facebook: input.facebook,
    adAccountLinkGiven: looksLikeAdAccount(input.facebook), site: siteRead(brand), siteError, samples,
    ...(o.firstTouch ? { firstTouch: o.firstTouch } : {}),
  };
  await prisma.adsEvent.create({ data: { name: FREE_AUDIT_REQUESTED, props: props as object } });
  // The one email (the visitor asked for it; transactional, one per request, rate-limited per email and IP). An address
  // on the outbound suppression list gets none (the on-page report still works). A send failure never loses the report.
  const dom = input.email.split("@")[1] ?? "";
  const suppressed = await prisma.outboundSuppression.findFirst({ where: { value: { in: [input.email, dom] } }, select: { id: true } }).catch(() => null);
  if (suppressed) return { ok: true, token: queued.token };
  const mail = buildAuditEmail({ base: o.base, token: queued.token, website: input.website });
  await sendAdsMail({ to: input.email, ...mail }).catch((e) => console.error("[free-audit] email failed", e));
  return { ok: true, token: queued.token };
}

/** The report for a token (null = unknown token). Pending while the Meta scan runs; ready once it is done or failed. */
export async function loadFreeAuditReport(token: string): Promise<FreeAuditReport | null> {
  if (!FREE_AUDIT_TOKEN_RE.test(token)) return null;
  const ev = await prisma.adsEvent.findFirst({ where: { name: FREE_AUDIT_REQUESTED, props: { path: ["token"], equals: token } }, select: { props: true } }).catch(() => null);
  if (!ev) return null;
  const p = (ev.props ?? {}) as StoredProps;
  const scan = await auditByToken(token, null);
  const done = scan?.status === "done";
  const audit = scan && scan.status === "done" && scan.ok ? scan.audit : null;
  const adLibraryError = scan && scan.status === "done" && !scan.ok ? scan.error : null;
  const site = p.site ?? null;
  return {
    status: done ? "ready" : "pending",
    website: p.website ?? "", facebook: p.facebook ?? null, adAccountLinkGiven: Boolean(p.adAccountLinkGiven),
    audit, adLibraryError, site, siteError: p.siteError ?? null, samples: Array.isArray(p.samples) ? p.samples.slice(0, 3) : [],
    nextSteps: done ? nextSteps(audit, site) : [],
  };
}
export { AUDIT_HONESTY };
