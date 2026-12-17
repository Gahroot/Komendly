import type {Prisma} from '@prisma/client';
import {isInternalAccount} from '../../revenue/economics';
import { PACK_TEST, armFor, packArm, packPayment, summarizePackTest, type PackReport, type PackResult } from './pack-outcomes';

const DAY=86400000;
type Db=Pick<Prisma.TransactionClient,'adsEvent'|'user'|'adsWorkspace'|'creditLedger'|'adsRefund'|'adRun'>;
const latest=(db:Db)=>db.adsEvent.findFirst({where:{name:'komendly_scorecard'},orderBy:{createdAt:'desc'},select:{props:true,createdAt:true}});
export async function activePackArm(db:Db,workspaceId:string){
  return packArm(workspaceId,await latest(db),Date.now());
}

// The client reports visibility only. It cannot nominate a workspace, choose its arm or report a sale.
export async function recordPackView(db:Db,workspaceId:string,userId:string,runId:string){
  const arm=await activePackArm(db,workspaceId);
  if(!arm)return;
  const run=await db.adRun.findFirst({where:{id:runId,workspaceId,isTrial:true,userId,status:{in:['completed','partial']}},select:{id:true}});
  if(!run)return;
  const where={name:'pack_guide_seen',workspaceId,runId};
  if(await db.adsEvent.findFirst({where,select:{id:true}}))return;
  await db.adsEvent.create({data:{...where,userId,props:{test:PACK_TEST,arm}}});
}

// Only the earliest visible guide after a server-recorded trial export per external owner is eligible.
// Refunded workspaces are conservatively excluded from wins, even when the refund could be for another product.
export async function loadPackReport(db:Db,now:Date):Promise<PackReport>{
  const snapshot=await latest(db);
  const previous=(snapshot?.props as {packTest?:PackReport}|null)?.packTest;
  const views=await db.adsEvent.findMany({where:{name:'pack_guide_seen',props:{path:['test'],equals:PACK_TEST},createdAt:{lt:now}},select:{runId:true,workspaceId:true,userId:true,createdAt:true,props:true},orderBy:{createdAt:'asc'}});
  const results:PackResult[]=[];
  const stopped=previous?.test===PACK_TEST&&previous.stop;
  if(!views.length)return summarizePackTest(results,+now,stopped);
  const ids=[...new Set(views.flatMap(v=>v.workspaceId?[v.workspaceId]:[]))];
  const workspaceId={in:ids};
  const [owners,users,events,refunds,credits]=await Promise.all([
    db.adsWorkspace.findMany({where:{id:workspaceId},select:{id:true,ownerId:true}}),
    db.user.findMany({where:{id:{in:views.flatMap(v=>v.userId?[v.userId]:[])}},select:{id:true,email:true,isAdmin:true}}),
    db.adsEvent.findMany({where:{workspaceId,name:{in:['export_downloaded','checkout_started','purchased','launch_guide_opened']},createdAt:{lt:now}},select:{name:true,workspaceId:true,userId:true,createdAt:true,runId:true,props:true}}),
    db.adsRefund.findMany({where:{workspaceId,amountCents:{gt:0}},select:{workspaceId:true}}),
    db.creditLedger.findMany({where:{workspaceId,reason:'topup',delta:{gt:0},note:'unlock_pack'},select:{workspaceId:true,stripeRef:true}}),
  ]);
  const seen=new Set<string>();
  for(const v of views){
    const id=v.workspaceId,at=+v.createdAt,uid=v.userId;
    if(!uid||!id||!v.runId||seen.has(uid)||!owners.some(w=>w.id===id&&w.ownerId===uid))continue;
    const user=users.find(u=>u.id===uid);
    if(!user?.email||user.isAdmin||isInternalAccount(user.email)||(v.props as {arm?:string})?.arm!==armFor(id))continue;
    const mine=events.filter(e=>e.workspaceId===id);
    // The client signal fires at download start. Allow time for the ZIP response to finish.
    if(!mine.some(e=>e.name==='export_downloaded'&&e.userId===uid&&e.runId===v.runId&&+e.createdAt>=at-DAY&&+e.createdAt<=at+600000))continue;
    if(mine.some(e=>e.name==='purchased'&&+e.createdAt<=at))continue;
    seen.add(uid);
    const after=mine.filter(e=>+e.createdAt>at&&+e.createdAt<=at+7*DAY);
    const fulfilled=new Set(credits.flatMap(c=>c.workspaceId===id&&c.stripeRef?[c.stripeRef]:[]));
    const paid=after.some(e=>e.name==='purchased'&&packPayment({...e.props as Omit<Parameters<typeof packPayment>[0],'at'>,at:+e.createdAt},at,fulfilled));
    results.push({arm:armFor(id),enrolledAt:at,paid,checkout:after.some(e=>e.name==='checkout_started'&&(e.props as {key?:string})?.key==='unlock_pack'),refunded:paid&&refunds.some(r=>r.workspaceId===id)});
  }
  return summarizePackTest(results,+now,stopped);
}
