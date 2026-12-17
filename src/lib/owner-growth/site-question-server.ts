import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { AdsHttpError } from '@/lib/ads/workspace';
import { hashIdentity, rateLimit } from '@/lib/ads/abuse';
import { inboundToken, ingestInbound } from './server';
import { PILOT_SEND_FLAG } from './contracts';
import { pilotEligible, validPilotRule } from './internal-pilot';
import { accountKey } from './pilot-history-server';
import { requestedLanguage } from './localized-reply';
import { activeStanding } from './pipeline';

// No routing, timestamps, consent type, signature or mode is ever accepted from the browser.
export const siteQuestion = z.strictObject({
  id: z.uuid(), email: z.string().trim().max(254).email().toLowerCase(),
  question: z.string().trim().min(8).max(1200), consent: z.literal(true), language:z.string().refine(x=>Boolean(requestedLanguage(x))).optional(),
});

export function siteQuestionMode() {
  if (process.env.KOMENDLY_PRICING_INQUIRIES === 'practice' && process.env.NODE_ENV !== 'production') {
    const url = new URL(process.env.DATABASE_URL || 'http://invalid');
    if (url.hostname === '127.0.0.1' && url.port === '49781') return 'practice';
  }
  if (process.env.KOMENDLY_PRICING_INQUIRIES === 'enabled' && process.env.VERCEL_ENV === 'production'
    && process.env.KOMENDLY_INQUIRY_WORKSPACE_ID?.trim() && (process.env.KOMENDLY_SITE_SIGNING_SECRET?.trim().length ?? 0) >= 32) return 'live';
  return null;
}

function closed(): never { throw new AdsHttpError(503, 'unavailable', 'Questions are temporarily unavailable. Please try again later.'); }

// The public page is CDN cached. Only a private, no-store request may expose
// a verified visitor address, and only while the exact policy is actionable.
async function approvedTarget(workspaceId:string, visitorId?:string) {
  const ws = await prisma.adsWorkspace.findUnique({ where:{id:workspaceId}, select:{ownerId:true,adsPlan:true,subscriptionStatus:true,suspendedAt:true,
    growthService:{select:{siteUrl:true,briefConfirmedAt:true,inboundKeyVersion:true,status:true}}} });
  const service = ws?.growthService;
  if (!ws || ws.ownerId === visitorId || !service?.briefConfirmedAt || service.status !== 'active' || !pilotEligible(workspaceId,ws,service)) closed();
  const policy = await activeStanding(prisma,workspaceId);
  if (!policy?.expiresAt || +policy.expiresAt <= Date.now() || policy.approvedByUserId !== ws.ownerId || policy.approvedAt < service.briefConfirmedAt || !validPilotRule(policy)) closed();
  return service;
}

// Configuration readiness is not permission to send. Visitor requests always recheck the switch.
export async function pilotReadyForAdmin(): Promise<boolean> {
  const id = process.env.KOMENDLY_INQUIRY_WORKSPACE_ID?.trim();
  if (!id || siteQuestionMode() !== 'live') return false;
  const service = await approvedTarget(id);
  return Boolean(inboundToken(id,service.inboundKeyVersion));
}

async function liveTarget(workspaceId:string, visitorId:string) {
  const service = await approvedTarget(workspaceId, visitorId);
  const flag = await prisma.adsFeatureFlag.findUnique({where:{key:PILOT_SEND_FLAG},select:{enabled:true}});
  if (!flag?.enabled) closed();
  return service;
}

export async function availableTo(visitorId:string) {
  const workspaceId = process.env.KOMENDLY_INQUIRY_WORKSPACE_ID?.trim();
  if (!workspaceId || siteQuestionMode() !== 'live') return false;
  return liveTarget(workspaceId,visitorId).then(s=>Boolean(inboundToken(workspaceId,s.inboundKeyVersion))).catch(()=>false);
}

type Visitor = { id:string; email:string; emailVerifiedAt:Date|null };
export async function submitSiteQuestion(input: unknown, ip?: string, visitor?: Visitor|null) {
  const mode = siteQuestionMode();
  const workspaceId = process.env.KOMENDLY_INQUIRY_WORKSPACE_ID?.trim();
  const secret = process.env.KOMENDLY_SITE_SIGNING_SECRET?.trim();
  if (!mode || !workspaceId || !secret || secret.length < 32) closed();
  const parsed = siteQuestion.safeParse(input);
  if (!parsed.success) throw new AdsHttpError(422, 'invalid', 'Enter a valid email, a question of at least 8 characters and permission to reply.');
  const {id,email,question,language='en'} = parsed.data;
  if (mode === 'live' && (!visitor?.emailVerifiedAt || email !== visitor.email.trim().toLowerCase())) closed();
  if (mode === 'live' && (!ip || !await rateLimit(`question:ip:${hashIdentity('question-ip',ip)}`,8,3600)
    || !await rateLimit(`question:email:${hashIdentity('question-email',email)}`,3,3600))) {
    throw new AdsHttpError(429, 'limited', 'Too many questions. Please try again later.');
  }
  const service = mode === 'live' ? await liveTarget(workspaceId,visitor!.id)
    : (await prisma.adsWorkspace.findUnique({where:{id:workspaceId},select:{growthService:{select:{inboundKeyVersion:true}}}}))?.growthService;
  if (!service) closed();
  const token = inboundToken(workspaceId,service.inboundKeyVersion);
  if (!token) closed();
  const now = Date.now();
  const sign = (s:string) => createHmac('sha256',secret).update(s).digest('hex');
  // Reuse the same receipt on retry, but don't silently drop a corrected message.
  const body = {id:`pricing-${sign(JSON.stringify([mode,id,email,question,language]))}`,email,message:question,source:'web_form',consent:'inquiry',test:mode === 'practice',fields:{page:'/pricing',reply_language:language,...(visitor?{visitor_key:accountKey(visitor.id)}:{}),verified_visitor:mode === 'live' ? 'yes' : 'no'}};
  const signature = `${now}.${sign(JSON.stringify(['site-v1',workspaceId,String(now),body]))}`;
  const result = await ingestInbound(workspaceId,token,body,now,signature);
  if (result.mode !== (mode === 'practice' ? 'test' : 'live')) closed();
  return {practice: mode === 'practice', duplicate: result.status === 'duplicate'};
}
