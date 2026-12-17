import {it,expect} from 'vitest';
import {entryCohorts} from '../acquisition';
const day=86400000,now=40*day;
const example={at:now-14*day,id:'id',touch:{landing:'/ad-examples/electricians'},exports:[now-10*day,now-8*day,now-day],firstPaidAt:now-8*day};
it('matures first and second weeks separately, deduplicates exports, and gives paid attribution priority',()=>{
 const [tools,meta,other]=entryCohorts([example,{...example,at:now-day},{...example,touch:{...example.touch,fbclid:'abc'}},{...example,touch:null,firstPaidAt:now-2*day}],now);
 expect(tools).toMatchObject({signups:2,observed:1,downloads:1,returned:1,eligible:1,paid:1});
 expect(meta).toMatchObject({signups:1,paid:1});
 expect(other).toMatchObject({signups:1,paid:0});
});
it('never presents pre-signup downloads or late first exports as returns',()=>{
 expect(entryCohorts([{...example,exports:[now-15*day,now-7*day]},{...example,at:now-29*day}],now)[0]).toMatchObject({signups:1,eligible:0,returned:0,downloads:0});
});
