import {createHash} from 'node:crypto';
import {prisma} from '@/lib/prisma';
import {AdsHttpError} from '@/lib/ads/workspace';
import type {TeamAccess} from '@/lib/ads/team/server';
import {briefSchema,INQUIRY_WORKFLOW,KOMENDLY_SITE_SOURCE} from './contracts';
import {detailsOf,factSchema,feedbackSchema,historyRow,rateReply} from './pilot-history';
import {pilotEligible} from './internal-pilot';

const denied=():never=>{throw new AdsHttpError(403,'not_available','This question is not available.');};
export const accountKey=(id:string)=>createHash('sha256').update(`komendly-pricing-v1:${id}`).digest('hex');
const website={source:'web_form',sourceAccountId:KOMENDLY_SITE_SOURCE,sourceObjectId:{startsWith:'s_pricing-'},mode:'live',mergedIntoId:null,consent:'inquiry'} as const;
const posted={workflow:INQUIRY_WORKFLOW,mode:'live',state:{in:['sent','confirmed']},providerRef:{not:null},sentAt:{not:null}};
export async function pilotHistory(workspaceId:string){
  const rows=await prisma.growthOpportunity.findMany({where:{...website,workspaceId,receivedAt:{gte:new Date(Date.now()-90*86400000)},details:{path:['verified_visitor'],equals:'yes'}},
    orderBy:{receivedAt:'desc'},take:500,select:{message:true,receivedAt:true,details:true,outcome:true,outcomeEvidence:true,outcomeLink:true,outcomeAt:true,
      attempts:{where:{workspaceId,workflow:INQUIRY_WORKFLOW},select:{state:true,sentAt:true,providerRef:true,evidence:true}}}});
  return rows.map(historyRow);
}
export async function approveAnswer(access:TeamAccess,raw:unknown){
  const f=factSchema.safeParse(raw);
  if (!f.success) throw new AdsHttpError(422,'bad_fact','Use a short product fact without prices, guarantees, links or contact details.');
  const {workspace,user,role}=access;
  if(role!=='owner'||workspace.ownerId!==user.id) return denied();
  await prisma.$transaction(async tx=>{
    const service=await tx.growthService.findUnique({where:{workspaceId:workspace.id}});
    if(!service||!pilotEligible(workspace.id,workspace,service))return denied();
    const brief=briefSchema.parse(service.brief);
    if(brief.facts.some(x=>x.toLowerCase()===f.data.toLowerCase()))return;
    if(brief.facts.length>=30)throw new AdsHttpError(409,'brief_full','Review your 30 saved facts before adding another.');
    const saved=await tx.growthService.updateMany({where:{id:service.id,updatedAt:service.updatedAt},data:{brief:{...detailsOf(service.brief),facts:[...brief.facts,f.data]}}});
    if(saved.count!==1)throw new AdsHttpError(409,'brief_changed','The brief changed. Refresh and review before saving.');
  });
}

type Visitor={id:string;email:string;emailVerifiedAt:Date|null};
function delivered(workspaceId:string,user:Visitor){
  if(!user.emailVerifiedAt)return denied();
  const email=user.email.toLowerCase();
  return {...posted,workspaceId,recipient:email,opportunity:{...website,workspaceId,contactEmail:email,AND:[
    {details:{path:['verified_visitor'],equals:'yes'}},{details:{path:['visitor_key'],equals:accountKey(user.id)}}]}};
}
export async function visitorQuestions(workspaceId:string,user:Visitor){
  const [items,membership]=await Promise.all([
    prisma.growthActionAttempt.findMany({where:delivered(workspaceId,user),orderBy:{sentAt:'desc'},take:5,
      select:{id:true,sentAt:true,opportunity:{select:{message:true,details:true}}}}),
    prisma.adsWorkspaceMember.findFirst({where:{userId:user.id,workspace:{ownerId:user.id,suspendedAt:null}},orderBy:{createdAt:'asc'},select:{workspace:{select:{name:true,creditBalance:true}}}})
  ]);
  return {balance:membership?.workspace.creditBalance??null,balanceFor:membership?.workspace.name??null,questions:items.map(a=>{
    const rating=feedbackSchema.safeParse(detailsOf(a.opportunity?.details).buyer_rating);
    return {attemptId:a.id,message:a.opportunity?.message??'',rating:rating.success?rating.data:null};
  })};
}
export async function rateDelivered(workspaceId:string,user:Visitor,input:unknown){
  const {attemptId,rating}=rateReply.parse(input);
  return prisma.$transaction(async tx=>{
    const attempt=await tx.growthActionAttempt.findFirst({where:{id:attemptId,...delivered(workspaceId,user)},select:{opportunity:{select:{id:true,updatedAt:true,details:true}}}});
    const opp=attempt?.opportunity;
    if(!opp)return denied();
    const saved=await tx.growthOpportunity.updateMany({where:{id:opp.id,workspaceId,updatedAt:opp.updatedAt},data:{details:{...detailsOf(opp.details),buyer_rating:rating}}});
    if(saved.count!==1)throw new AdsHttpError(409,'question_changed','Refresh to see the latest answer.');
    return {rating};
  });
}
