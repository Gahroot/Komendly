import { createHash } from 'node:crypto';
import { PILOT_DAILY_LIMIT, PILOT_SCOPE, pilotApprovalText, quietHoursSchema } from './contracts';

// A server-only exception for exactly one owner/desk pair, never a subscription.
// No user-controlled profile, email suffix, team role or site URL alone can grant it.
const APPROVED_BINDING = '12e9fa4531ab847e7e5d8727c4740cd2b330dcf1a45b72ec2460c53296572c7f';
type Desk = { ownerId:string; adsPlan:string; subscriptionStatus:string; suspendedAt: Date|null };
export function pilotEligible(id:string, ws:Desk, service:{siteUrl:string|null;briefConfirmedAt:Date|null}) {
  if (!service.briefConfirmedAt || !/^https:\/\/(www\.)?komendly\.com\/?$/i.test(service.siteUrl ?? '') || ws.suspendedAt
    || ws.adsPlan !== 'trial' || ws.subscriptionStatus !== 'none') return false;
  const binding = createHash('sha256').update(`site-pilot:v1:${id}:${ws.ownerId}`).digest('hex');
  if (binding === APPROVED_BINDING) return true;
  // Local test identity is accepted only by the disposable harness, never by a release.
  return process.env.NODE_ENV !== 'production' && process.env.KOMENDLY_PRICING_INQUIRIES === 'practice'
    && /^postgres(?:ql)?:\/\/testowner:[^@/]+@127\.0\.0\.1:49781\//.test(process.env.DATABASE_URL ?? '')
    && process.env.KOMENDLY_TEST_DESK_BINDING === binding;
}

type Policy = {recipientsRule:unknown;messageRules:unknown;stopTriggers:unknown;quietHours:unknown;approvalText:string;expiresAt:Date|null;approvedAt:Date;spendLimitMinor:number};
export function validPilotRule(p:Policy) {
  const recipients = p.recipientsRule as {siteScope?:string}|null;
  const message = p.messageRules as {allowPrices?:boolean;allowLinks?:boolean}|null;
  const cap = (p.stopTriggers as {maxSendsPerDay?:number}|null)?.maxSendsPerDay;
  const quiet = quietHoursSchema.nullable().safeParse(p.quietHours);
  return recipients?.siteScope === PILOT_SCOPE && message?.allowPrices === false && message.allowLinks === false && p.spendLimitMinor === 0
    && cap !== undefined && Number.isInteger(cap) && cap > 0 && cap <= PILOT_DAILY_LIMIT && quiet.success && p.expiresAt !== null
    && +p.expiresAt - +p.approvedAt <= 90*86400000 && p.approvalText === pilotApprovalText(cap,p.expiresAt.toISOString().slice(0,10),quiet.data);
}
