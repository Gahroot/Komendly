import {evaluateExperiment, hash32} from '../../revenue/experiments';
import type { PackArm } from '../../ads/pack-path';

const DAY = 86400000;
export const PACK_TEST = 'saved-preview-v1';
export const armFor = (workspaceId:string):PackArm => hash32(`${PACK_TEST}:${workspaceId}`)%2 ? 'preview' : 'guide';
export type PackResult = {
  arm:PackArm; enrolledAt:number; checkout:boolean; paid:boolean; refunded:boolean;
};

export function summarizePackTest(rows:PackResult[],now:number,previousStop=false) {
  const counts = (['guide','preview'] as const).map(arm=>{
    const enrolled=rows.filter(r=>r.arm===arm);
    const mature=enrolled.filter(r=>r.enrolledAt+7*DAY<=now);
    return {variantId:arm,exposures:mature.length,pending:enrolled.length-mature.length,
      checkouts:mature.filter(r=>r.checkout).length,conversions:mature.filter(r=>r.paid&&!r.refunded).length,
      refunded:enrolled.filter(r=>r.refunded).length};
  });
  const evaluation = evaluateExperiment(counts,{minPerVariant:50,controlId:'guide'});
  // No automatic rollout. Revert on evidence of harm, or review after a fixed observation period.
  const first=rows.reduce((at,r)=>Math.min(at,r.enrolledAt),now);
  const stop=previousStop || now-first>=90*DAY || counts[1]!.refunded>=2 || evaluation.verdict==='winner' || evaluation.verdict==='loser';
  return {test:PACK_TEST,counts,stop,verdict:evaluation.verdict,best:evaluation.winnerId};
}
export type PackReport = ReturnType<typeof summarizePackTest>;

export function packArm(workspaceId:string, snapshot: {createdAt:Date; props:unknown}|null,now:number):PackArm|null {
  const report=(snapshot?.props as {packTest?:PackReport}|null)?.packTest;
  if (!snapshot || now-Number(snapshot.createdAt)>36*3600000 || report?.test!==PACK_TEST || report.stop!==false) return null;
  return armFor(workspaceId);
}

type Receipt = {at:number;key:unknown;livemode:unknown;checkoutSessionId:unknown;amountCents:unknown;currency:unknown};
export function packPayment(receipt:Receipt,at:number,fulfilled:ReadonlySet<string>) {
  const id=receipt.checkoutSessionId;
  return receipt.at>at && receipt.at<=at+7*DAY && receipt.key==='unlock_pack' && receipt.livemode===true && receipt.currency==='usd'
    && typeof receipt.amountCents==='number' && Number.isInteger(receipt.amountCents) && receipt.amountCents>0
    && typeof id==='string' && /^cs_live_[a-zA-Z0-9]+$/.test(id) && fulfilled.has(`checkout:${id}`);
}
