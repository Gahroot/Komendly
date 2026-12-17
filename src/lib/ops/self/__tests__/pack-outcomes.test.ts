import {it,expect} from 'vitest';
import {armFor, packArm, packPayment,summarizePackTest} from '../pack-outcomes';
import {packPath} from '../../../ads/pack-path';
const now=Date.now(),day=86400000;
const row={arm:'preview' as const,enrolledAt:now-7*day,checkout:true,paid:false,refunded:false};
it('does not call checkouts or immature cohorts a gain',()=>{
 const report=summarizePackTest([row,{...row,paid:true,enrolledAt:now-day},{...row,paid:true,refunded:true}],now);
 expect(report.counts[1]).toMatchObject({exposures:2,conversions:0,checkouts:2,pending:1,refunded:1});
 expect(report.verdict).toBe('insufficient');
});
it('holds the same workspace in one arm, defaults off on missing or stale evidence, and stops on risk or expiry',()=>{
 const snapshot={createdAt:new Date(now),props:{packTest:summarizePackTest([],now)}};
 expect(packArm('w',snapshot,now)).toBe(armFor('w'));
 expect(packArm('w',null,now)).toBeNull();
 expect(packArm('w',snapshot,now+2*day)).toBeNull();
 expect(summarizePackTest([{...row,enrolledAt:now-90*day}],now).stop).toBe(true);
 expect(summarizePackTest([row,row].map(r=>({...r,refunded:true})),now).stop).toBe(true);
 expect(summarizePackTest([],now,true).stop).toBe(true);
});
it('only counts a fulfilled live pack payment in the next seven days',()=>{
 const r={at:now,key:'unlock_pack',livemode:true,checkoutSessionId:'cs_live_12',amountCents:900,currency:'usd'};
 const ledger=new Set(['checkout:cs_live_12','checkout:cs_test_12']);
 expect(packPayment(r,row.enrolledAt,ledger)).toBe(true);
 for(const edit of [{at:now+1},{at:row.enrolledAt},{key:'starter'},{checkoutSessionId:'cs_test_12'},{livemode:false},{amountCents:0}]) expect(packPayment({...r,...edit},row.enrolledAt,ledger)).toBe(false);
 expect(packPayment(r,row.enrolledAt,new Set())).toBe(false);
});
it('targets only ready and locked content which has a preview',()=>{
 const ad={status:'ready' as const,locked:true,lockedPreviewUrl:'preview'};
 expect(packPath('preview',true,[ad])?.anchor).toBe('locked-pack-title');
 expect(packPath('preview',true,[{...ad,bonusKind:'motion'}])?.anchor).toBe('bonus-title');
 expect(packPath(null,true,[ad])).toBeNull();
 expect(packPath('preview',false,[ad])).toBeNull();
 expect(packPath('preview',true,[{...ad,locked:false},{...ad,status:'failed'},{...ad,lockedPreviewUrl:null}])).toBeNull();
});
