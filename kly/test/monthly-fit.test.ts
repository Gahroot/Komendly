import {it,expect} from 'vitest';
import type {OutboundLead} from '@prisma/client';
import {inMonthlyTest,LIMIT,MONTHLY_TEST,monthlyMail,monthlyFit,reserveMonthly} from '../src/monthly-fit';
import {fakeDb} from './fakes';
import {assignLeads} from '../src/sender';
const date=new Date('2026-12-17T17:30:00Z');
const l={id:'lead',region:'MI',niche:'photographers',timezone:'America/Detroit',email:'info@maplestreetphotos.com',website:'https://maplestreetphotos.com/',domain:'maplestreetphotos.com',emailFoundOn:'https://maplestreetphotos.com/contact',emailCheck:'valid',emailCheckedAt:date,score:64,systemData:null,step:0,giftId:'a',giftToken:'abc',qualityScore:8,status:'ad_made',adId:'a',armIds:[],qualification:{isLocalSmb:true,isLegal:false,sellsToConsumers:true,chainOrFranchise:false,benefitsFromSocialAds:true,excludedType:'none'}} as unknown as OutboundLead;
const ctx={step:1 as const,niche:l.niche,businessName:'Sample',city:'Detroit',senderName:'Ozzy',postalAddress:'Test Road, MI 48009',claimUrl:'https://www.komendly.com/g/demo',unsubscribeUrl:'https://www.komendly.com/u/demo'};
it('fits uncontacted, verified US business inboxes only during the test period',()=>{
 expect(monthlyFit(l,date)).toBe(true);
 for(const edit of [{step:1},{status:'replied'},{emailCheck:'catch_all'},{region:'ON'},{niche:'law firms'},{emailFoundOn:'https://thirdparty.com'}, {emailCheckedAt:null},{replyIntent:'not_now'},{systemData:{copyTest:MONTHLY_TEST}},{signedUpAt:date},{paidAt:date},{voiceStatus:'queued'},{error:'smtp timeout'},{qualityScore:5},{qualification:null}])expect(monthlyFit({...l,...edit},date)).toBeFalsy();
 expect(monthlyFit(l,new Date('2027-01-01'))).toBe(false);
});
it('keeps real terms, one claim link and opt out with no promise or extra promotion',()=>{
 const out=monthlyMail(ctx)!;
 expect(out.subject).toBe('ready-to-run ads for next week');
 for(const part of ['$197/month','renews monthly','Cancel online','advertisement',ctx.postalAddress,ctx.claimUrl,ctx.unsubscribeUrl,'mini session'])expect(out.text).toContain(part);
 expect(out.text).not.toMatch(/Cyber Week|\$97|guaranteed|made you/i);
 expect(out.text.match(/https:/g)).toHaveLength(2);
 expect(monthlyMail({...ctx,step:2})).toBeNull();
 expect(monthlyMail({...ctx,postalAddress:''})).toBeNull();
 expect(monthlyMail({...ctx,claimUrl:'https://fake.test'})).toBeNull();
});
const guards={adsFeatureFlag:{findUnique:()=>({enabled:true})},klySettings:{findUnique:()=>({enabled:true,targetCountries:['US'],voiceEnabled:false,minLeadScore:55,minQualityScore:7})},outboundLead:{updateMany:()=>({count:1})}};
it('reserves unique slots only up to twenty including uncertain attempts',async()=>{
 const first19=Array.from({length:19},(_,i)=>({id:`${MONTHLY_TEST}:${i+1}`}));
 const f=fakeDb({...guards,klyDecision:{findMany:()=>first19}});
 expect(await reserveMonthly(f.db,l,'box',date)).toBe('reserved');
 expect(f.of('klyDecision','create')).toMatchObject([{data:{id:MONTHLY_TEST+':20'}}]);
 expect(f.of('outboundLead','updateMany')).toMatchObject([{data:{systemData:{copyTest:MONTHLY_TEST}}}]);
 // Gap in existing slot IDs (e.g. :7 removed while :20 exists) reuses :7 instead of colliding on :20.
 const gapped=Array.from({length:LIMIT},(_,i)=>({id:`${MONTHLY_TEST}:${i+1}`})).filter((r)=>r.id!==`${MONTHLY_TEST}:7`);
 const fg=fakeDb({...guards,klyDecision:{findMany:()=>gapped}});
 expect(await reserveMonthly(fg.db,l,'box',date)).toBe('reserved');
 expect(fg.of('klyDecision','create')).toMatchObject([{data:{id:MONTHLY_TEST+':7'}}]);
 const full=fakeDb({...guards,klyDecision:{findMany:()=>Array.from({length:LIMIT},(_,i)=>({id:`${MONTHLY_TEST}:${i+1}`}))}});
 expect(await reserveMonthly(full.db,l,'box',date)).toBe('closed');
 expect(full.of('outboundLead','updateMany')).toHaveLength(0);
});
it('honors stops and other contact history even if selection raced',async()=>{
 const cases:NonNullable<Parameters<typeof fakeDb>[0]>[]=[{outboundSuppression:{count:()=>1}},{user:{count:()=>1}},{outboundSend:{count:()=>1}},{adsEvent:{count:()=>1}},{adsEvent:{findFirst:()=>({name:'ops_emergency_stop'})}},{adsFeatureFlag:{findUnique:()=>null}},{outboundLead:{updateMany:()=>({count:0})}}];
 for (const blocked of cases){
  const f=fakeDb({...guards,...blocked});
  expect(await reserveMonthly(f.db,l,'box',date)).toBe('skip');
  expect(f.of('klyDecision','create')).toHaveLength(0);
 }
});
it('neither retries ambiguous submissions nor follows up on a delivered pilot',async()=>{
 const systemData={copyTest:MONTHLY_TEST};expect(inMonthlyTest(systemData)).toBe(true);
 const f=fakeDb({outboundLead:{findMany:()=>[{...l,systemData,status:'queued'},{...l,systemData,id:'two',status:'sent',mailboxId:'box',step:1,lastSentAt:new Date(+date-7*86400000)}]}});
 expect((await assignLeads(f.db,['box'],date,4,2)).size).toBe(0);
});
