import {it,expect} from 'vitest';
import {loadPackReport} from '../pack-outcomes-server';
import {armFor,PACK_TEST} from '../pack-outcomes';
const now=new Date(), at=new Date(+now-9*86400000);
const v={workspaceId:'w',runId:'r',userId:'u',createdAt:at,props:{arm:armFor('w'),test:PACK_TEST}};
async function read(options:{refunded?:boolean;internal?:boolean;foreign?:boolean;early?:boolean;wrongLedger?:boolean;stopped?:boolean}={}){
  const paid=new Date(+at+(options.early?-1:1)*86400000);
  const rows=[{...v,name:'export_downloaded',runId:options.foreign?'other':'r'},
    {...v,name:'checkout_started',createdAt:paid,props:{key:'unlock_pack'}},
    {...v,name:'purchased',createdAt:paid,props:{key:'unlock_pack',checkoutSessionId:'cs_live_ab',livemode:true,currency:'usd',amountCents:900}}];
  const db={adsEvent:{findFirst:async()=>({props:{packTest:{test:PACK_TEST,stop:!!options.stopped}}}),findMany:async({where}:{where:{name:unknown}})=>where.name==='pack_guide_seen'?[v,v]:rows},
    user:{findMany:async()=>[{id:'u',email:options.internal?'test@komendly.com':'customer@shop.invalid'}]},
    creditLedger:{findMany:async()=>[{workspaceId:'w',stripeRef:options.wrongLedger?'checkout:cs_live_cd':'checkout:cs_live_ab'}]},
    adsWorkspace:{findMany:async()=>[{id:'w',ownerId:'u'}]},adsRefund:{findMany:async()=>options.refunded?[{workspaceId:'w'}]:[]}};
  const report=await loadPackReport(db as unknown as Parameters<typeof loadPackReport>[0],now);
  return {...report.counts.find(c=>c.variantId===v.props.arm),stop:report.stop};
}
it('pairs the same buyer, run and fulfillment once, and preserves stop decisions',async()=>{
  expect(await read({stopped:true})).toMatchObject({checkouts:1,exposures:1,conversions:1,stop:true});
  expect(await read({refunded:true})).toMatchObject({refunded:1,conversions:0});
  expect(await read({wrongLedger:true})).toMatchObject({checkouts:1,conversions:0});
  for(const invalid of [{internal:true},{foreign:true},{early:true}])expect(await read(invalid)).toMatchObject({exposures:0,conversions:0});
});
