import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { dispatchAttempt, payloadHash, type PipelineDeps } from '../pipeline';

// Opt-in only on the disposable, loopback test cluster. No SMTP or real accounts.
it.skipIf(process.env.REPLY_TEST_DB !== 'local')('one daily slot across simultaneous web and worker attempts, including uncertain delivery', async () => {
  const url = new URL(process.env.DATABASE_URL!);
  expect([url.hostname,url.port,url.username]).toEqual(['127.0.0.1','49781','testowner']);
  const db = new PrismaClient();
  const workflow = 'inquiry_first_response';
  const send = vi.fn<PipelineDeps['send']>().mockResolvedValue({status:'uncertain',error:'simulated timeout'});
  const deps: PipelineDeps = { db, send, flagOn: async()=>true, secret:'test-only', appUrl:'https://fixture.invalid',
    notify: async()=>{}, text:async()=>{throw new Error('unexpected draft')}, textLabel:'unused' };
  try {
    const now = new Date();
    const {id:ownerId} = await db.user.create({data:{email:`${randomUUID()}@example.invalid`,passwordHash:'unused'}});
    const {id:workspaceId} = await db.adsWorkspace.create({data:{name:'Test',ownerId,adsPlan:'starter',subscriptionStatus:'active'}});
    await db.growthService.create({data:{workspaceId,briefConfirmedAt:now,siteUrl:'https://fixture.invalid'}});
    const policy = await db.growthPolicy.create({data:{workspaceId,workflow,scope:'standing',version:1,approvedByUserId:ownerId,approvalText:'fixture',approvedAt:now,
      recipientsRule:{zips:[],requireEmail:true,consent:['inquiry']},messageRules:{maxChars:1200,allowPrices:false,allowLinks:false,forbidPhrases:[]},
      stopTriggers:{maxSendsPerDay:1,maxRecentFailures:3},expiresAt:new Date(+now + 86400000)}});
    const ids:string[]=[];
    for (let i=0;i<3;i++) {
      const recipient = `test-${i}@example.invalid`;
      const {id:opportunityId} = await db.growthOpportunity.create({data:{workspaceId,source:'web_form',sourceObjectId:randomUUID(),contactEmail:recipient,occurredAt:now}});
      const payload={subject:'Your question',text:'How can we help? Test'};
      const a = await db.growthActionAttempt.create({data:{workspaceId,workflow,opportunityId,recipient,policyVersion:1,policyId:policy.id,
        payload,payloadHash:payloadHash(payload,recipient),idempotencyKey:randomUUID()}});
      ids.push(a.id);
    }
    const first = await Promise.all([dispatchAttempt(deps,ids[0]),dispatchAttempt(deps,ids[1])]);
    const last = await dispatchAttempt(deps,ids[2]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(first.map(a=>a?.state).sort()).toEqual(['denied','unconfirmed']);
    expect(last?.decisionReasons).toContain('stop_trigger_daily_cap');
  } finally {await db.$disconnect()}
});
