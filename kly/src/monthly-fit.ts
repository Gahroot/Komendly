// Small, time-limited copy test on Kly's regular first messages. No independent queue, retry or spend.
import { Prisma, type OutboundLead } from '@prisma/client';
import { AD_DEPARTMENT_PRICE_CENTS } from '../../src/lib/ads/billing-config';
import { buildOutboundEmail, checkOutboundEmail, checkVariant, type OutboundCopyContext } from '../../src/lib/ads/outbound/copy';
import { domainOfUrl, extractOwnEmails } from '../../src/lib/ads/outbound/policy';
import type { Db } from './db';

export const MONTHLY_TEST = 'monthly-fit-dec26';
export const LIMIT = 20;
const start = Date.parse('2026-12-17T00:00:00Z');
const end = Date.parse('2026-12-31T00:00:00Z');
const states = new Set('AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC'.split(' '));
const themes = new Map([
  ['photographers', 'a mini session, a recent shoot and a seasonal booking'],
  ['dance studios', 'a beginner class, a teacher introduction and enrollment dates'],
  ['boutiques', 'a new arrival, an outfit idea and a weekend collection'],
  ['yoga studios', 'a class, an instructor and a workshop'],
  ['gyms', 'a class, a trainer introduction and a membership option'],
  ['bakeries', 'a seasonal bake, a custom order and a weekend special'],
  ['landscapers', 'a project, a seasonal tip and a maintenance service'],
  ['barbershops', 'a cut, a stylist introduction and a booking reminder'],
  ['hairdressers', 'a style, a stylist introduction and a booking reminder'],
  ['nail salons', 'a design, a color combination and a booking reminder'],
  ['pet boarding', 'a tour, a care tip and holiday availability'],
]);

export function inMonthlyTest(data: unknown) {
  return (data as { copyTest?: string } | null)?.copyTest === MONTHLY_TEST;
}

export function monthlyFit(l: OutboundLead, now: Date) {
  const q = l.qualification as Record<string,unknown> | null;
  return +now >= start && +now < end && AD_DEPARTMENT_PRICE_CENTS===19700 && themes.has(l.niche)
    && states.has(l.region ?? '') && l.timezone.startsWith('America/') && ['ad_made','queued'].includes(l.status)
    && l.emailCheck==='valid' && !!l.emailCheckedAt && +l.emailCheckedAt>=+now-45*86400000 && +l.emailCheckedAt<=+now
    && l.step===0 && !l.error && !l.system && l.systemData===null && !l.purgedAt && !l.userId && !l.workspaceId
    && !l.lastSentAt && !l.signedUpAt && !l.paidAt && !l.repliedAt && !l.clickedAt && !l.voiceStatus && !l.voicePushedAt
    && !l.replyIntent && !!l.giftToken && !!l.giftId && (l.score??0)>=55 && (!l.adId || (l.qualityScore??0)>=7)
    && q?.benefitsFromSocialAds===true && q?.isLocalSmb===true && q?.isLegal===false && q?.chainOrFranchise===false
    && q?.sellsToConsumers===true && q?.excludedType==='none' && /^[a-z0-9.-]+$/i.test(l.domain)
    && domainOfUrl(l.website)===l.domain && domainOfUrl(l.emailFoundOn)===l.domain
    && /^[\w.+-]+@[a-z0-9.-]+$/i.test(l.email) && extractOwnEmails(l.email,l.domain).includes(l.email.toLowerCase());
}

export function monthlyMail(ctx:OutboundCopyContext){
  const examples=themes.get(ctx.niche);
  if (!examples || ctx.step!==1 || !/^https:\/\/www\.komendly\.com\/g\/[\w-]+$/.test(ctx.claimUrl)
    || !/^https:\/\/www\.komendly\.com\/u\/[\w-]+$/.test(ctx.unsubscribeUrl) || !/\b\d{5}\b/.test(ctx.postalAddress)) return null;
  const subject='ready-to-run ads for next week';
  const body=[`Short on time to make ads each week? Try rotating three ideas: ${examples}.`,
    'See a free Facebook or Instagram ad from your website, no card needed:', '{link}',
    'If you need fresh ads weekly, Ozzy Ad Department makes them for you. You review and post. Regular price: $197/month, renews monthly until canceled. Cancel online.',
    'An advertisement from Komendly.'].join('\n\n');
  if(checkVariant('subject',subject)||checkVariant('body',body))return null;
  const used={...ctx,signalLine:null,seasonalHook:null,variant:{subject,body}};
  const mail=buildOutboundEmail(used);
  if(!mail.text.includes(examples)||!mail.text.includes('$197/month')||checkOutboundEmail(mail,used))return null;
  return {...mail,ctx:used,html:null,source:'fallback' as const,costMicros:0,error:null};
}

// Burn one unique slot and mark the lead one-shot BEFORE SMTP. A timeout or crash cannot release a slot or trigger a retry.
export async function reserveMonthly(db:Db,l:OutboundLead,mailboxId:string,now:Date):Promise<'reserved'|'skip'|'closed'>{
  if(!monthlyFit(l,now))return 'skip';
  return db.$transaction(async tx=>{
    const existing = await tx.klyDecision.findMany({ where: { kind: MONTHLY_TEST }, select: { id: true } });
    if (existing.length >= LIMIT) return 'closed';
    const taken = new Set(existing.map((r) => r.id));
    let slot = 1;
    while (taken.has(`${MONTHLY_TEST}:${slot}`)) slot++;
    const email=l.email.toLowerCase();
    const domain=`@${l.domain}`;
    const cutoff=new Date(+now-7*86400000);
    const flags=await tx.adsFeatureFlag.findUnique({where:{key:'outbound'},select:{enabled:true}});
    const settings=await tx.klySettings.findUnique({where:{id:'kly'},select:{enabled:true,voiceEnabled:true,targetCountries:true,minLeadScore:true,minQualityScore:true}});
    const latest=await tx.adsEvent.findFirst({where:{name:{in:['ops_emergency_stop','ops_emergency_resume']}},orderBy:{createdAt:'desc'},select:{name:true}});
    if (!flags?.enabled || !settings?.enabled || latest?.name==='ops_emergency_stop' || settings.voiceEnabled || !settings.targetCountries.includes('US') || (l.score??0)<settings.minLeadScore || (l.adId && (l.qualityScore??0)<settings.minQualityScore))return 'skip';
    if(await tx.outboundSuppression.count({where:{value:{in:[email,l.domain.toLowerCase(),email.split('@')[1]!],mode:'insensitive'}}}) ||
       await tx.user.count({where:{OR:[{email:{equals:email,mode:'insensitive'}},{email:{endsWith:domain,mode:'insensitive'}}]}}) ||
       await tx.outboundSend.count({where:{dryRun:false,OR:[{leadId:l.id},{toEmail:{equals:email,mode:'insensitive'}},{toEmail:{endsWith:domain,mode:'insensitive'},sentAt:{gte:cutoff}}]}}) ||
       await tx.adsEvent.count({where:{name:'ops_contact',createdAt:{gte:cutoff},OR:[{props:{path:['target'],equals:email}},{props:{path:['target'],equals:l.domain}},{props:{path:['target'],string_ends_with:domain}}]}}))return 'skip';
    const changed=await tx.outboundLead.updateMany({where:{id:l.id,step:0,mailboxId,status:'queued',email:l.email,emailCheck:'valid',purgedAt:null,userId:null,workspaceId:null,paidAt:null,signedUpAt:null,repliedAt:null,clickedAt:null,voiceStatus:null,lastSentAt:null,system:null,systemData:{equals:Prisma.DbNull}},data:{systemData:{copyTest:MONTHLY_TEST},armIds:l.armIds}});
    if(changed.count!==1)return 'skip';
    await tx.klyDecision.create({data:{id:`${MONTHLY_TEST}:${slot}`,kind:MONTHLY_TEST,summary:'One weekly ad pitch reserved, no follow-up.',data:{leadId:l.id}}});
    await tx.adsEvent.create({data:{name:'ops_contact',props:{target:l.domain,channel:'cold_email',source:MONTHLY_TEST}}});
    return 'reserved';
  },{isolationLevel:'Serializable'});
}
