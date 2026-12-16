import { randomUUID } from 'node:crypto';
import { it, expect } from 'vitest';
import { createDb, type Db } from '../db';
import { recentService } from './loop';

// Run on an explicitly designated disposable local database; roll back even on success.
it.skipIf(process.env.SUBSUCCESS_TEST_DB !== 'local')('credits paid service only across a matching live inquiry, send and provider payment, in order', async () => {
  const target = new URL(process.env.DATABASE_URL!);
  expect(target.hostname).toBe('127.0.0.1');
  expect(target.port).toBe('49781');
  const db = createDb();
  const rollback = new Error('fixture rollback');
  try {
    await db.$transaction(async tx => {
      const now = new Date('2026-12-14T00:00Z');
      const sentAt = new Date('2026-12-12T00:00Z');
      const occurredAt = new Date('2026-12-13T00:00Z');
      const user = await tx.user.create({data: {email:`${randomUUID()}@example.invalid`,passwordHash:'unused'}});
      const workspace = async () => (await tx.adsWorkspace.create({data:{ name: 'fixture', ownerId:user.id }})).id;
      const workspaceId = await workspace();
      const other = await workspace();
      const opportunity = await tx.growthOpportunity.create({data:{workspaceId, source:'web_form', sourceObjectId:randomUUID(), occurredAt:sentAt, outcome:'won', outcomeEvidence:'provider', outcomeLink:'reference'}});
      const opportunityId = opportunity.id;
      const receipt = await tx.growthPayment.create({data:{workspaceId, opportunityId, provider:'stripe',providerPaymentId:randomUUID(),kind:'invoice',currency:'USD',amountMinor:100,occurredAt,link:'reference'}});
      const check = () => recentService(tx as Db,workspaceId,null,now);
      expect(await check()).toBe(false);
      const action = await tx.growthActionAttempt.create({data:{workspaceId,opportunityId,workflow:'inquiry_first_response',sentAt,state:'sent',mode:'live',providerRef:'accepted',payload:{},payloadHash:'stub',idempotencyKey:randomUUID()}});
      expect(await check()).toBe(true);
      expect(await recentService(tx as Db,other,null,now)).toBe(false);
      expect(await recentService(tx as Db,workspaceId,null,new Date('2027-02-01'))).toBe(false);
      for(const change of [{mode:'test'}, {state:'unconfirmed'}, {workspaceId:other}, {sentAt:now}, {providerRef:null}]) {
        await tx.growthActionAttempt.update({where:{id:action.id}, data:{mode:'live',state:'sent',workspaceId,sentAt,providerRef:'accepted',...change}});
        expect(await check()).toBe(false);
      }
      await tx.growthActionAttempt.update({where:{id:action.id},data:{providerRef:'accepted'}});
      expect(await check()).toBe(true);
      for(const change of [{link:'association'}, {mode:'test'}, {refundedMinor:40}, {amountMinor:0}, {status:'refunded'}, {workspaceId:other}]) {
        await tx.growthPayment.update({where:{id:receipt.id}, data:{mode:'live',workspaceId,refundedMinor:0,amountMinor:100,status:'paid',link:'reference',...change}});
        expect(await check()).toBe(false);
      }
      throw rollback;
    }).catch(error => { if (error !== rollback) throw error; });
  } finally { await db.$disconnect(); }
});
