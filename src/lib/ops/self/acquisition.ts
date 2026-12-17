import type {Prisma} from '@prisma/client';
import {channelOfTouch,isInternalAccount,type Touch} from '../../revenue/economics';
import type {First10Customer} from '../../exec/first10';

const day=86400000;
const channels=['Tools and examples','Meta attributed','Other or unknown'] as const;
export type Entry={id:string;at:number;touch:Touch;exports:number[];firstPaidAt:number|null};
function source(t:Touch){
  const channel=channelOfTouch(t);
  if(channel==='meta_paid')return channels[1];
  if(channel==='sys_free_tools'||channel==='sys_industry_examples'||/^\/(tools|ad-examples)(?:[/?#]|$)/.test(t?.landing??''))return channels[0];
  return channels[2];
}

// Fixed observation time per signup: no comparing a day-old account with a month-old one.
export function entryCohorts(rows:Entry[],now:number){
  const groups=channels.map(label=>{
    const group=rows.filter(r=>source(r.touch)===label&&r.at>=now-28*day&&r.at<now);
    const firstWeek=group.filter(r=>now-r.at>=7*day);
    const downloaded=(r:Entry)=>r.exports.some(at=>at>=r.at&&at<r.at+7*day);
    const eligible=firstWeek.filter(r=>downloaded(r)&&now-r.at>=14*day);
    return {label,signups:group.length,observed:firstWeek.length,downloads:firstWeek.filter(downloaded).length,
      paid:firstWeek.filter(r=>r.firstPaidAt!==null && r.firstPaidAt>=r.at && r.firstPaidAt<r.at+7*day).length,
      eligible:eligible.length,returned:eligible.filter(r=>r.exports.some(at=>at>=r.at+7*day&&at<r.at+14*day)).length};
  });
  return groups;
}
export async function loadEntryCohorts(db:Pick<Prisma.TransactionClient,'adsEvent'|'adsWorkspace'|'user'>,customers:First10Customer[],now:Date){
  const where={createdAt:{gte:new Date(+now-28*day),lt:now}};
  const signups=await db.adsEvent.findMany({where:{...where,name:'signed_up'},select:{workspaceId:true,userId:true,createdAt:true,props:true},orderBy:{createdAt:'asc'}});
  const ids=signups.flatMap(s=>s.workspaceId?[s.workspaceId]:[]);
  const [users,workspaces,downloads]=await Promise.all([
    db.user.findMany({where:{id:{in:signups.flatMap(s=>s.userId?[s.userId]:[])}},select:{id:true,email:true,isAdmin:true}}),
    db.adsWorkspace.findMany({where:{id:{in:ids}},select:{id:true,ownerId:true}}),
    db.adsEvent.findMany({where:{...where,name:'export_downloaded',workspaceId:{in:ids}},select:{workspaceId:true,userId:true,createdAt:true}}),
  ]);
  const accounts=new Map<string,Entry>();
  for(const s of signups){
    const u=users.find(row=>row.id===s.userId),id=s.workspaceId;
    if(!id||!u?.email||u.isAdmin||isInternalAccount(u.email)||accounts.has(u.id)||!workspaces.some(w=>w.id===id&&w.ownerId===u.id))continue;
    const paid=customers.find(c=>c.workspaceId===id);
    accounts.set(u.id,{id,at:+s.createdAt,touch:(s.props as {firstTouch?:Touch})?.firstTouch??null,
      exports:downloads.filter(d=>d.workspaceId===id&&d.userId===s.userId).map(d=>+d.createdAt),firstPaidAt:paid?Date.parse(paid.firstPaidAt):null});
  }
  return entryCohorts([...accounts.values()],+now);
}
