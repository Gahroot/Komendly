import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {createHmac} from 'node:crypto';
const stub = vi.hoisted(()=>({ingest:vi.fn(), find:vi.fn(),policy:vi.fn(),flag:vi.fn(), throttle:vi.fn()}));
vi.mock('@/lib/prisma',()=>({prisma:{adsWorkspace:{findUnique:stub.find},adsFeatureFlag:{findUnique:stub.flag}}}));
vi.mock('../server',()=>({inboundToken:()=> 'test-token',ingestInbound:stub.ingest}));
vi.mock('../internal-pilot',()=>({pilotEligible:(_id:string,ws:typeof desk,svc:typeof desk.growthService)=>ws.adsPlan==='trial'&&ws.subscriptionStatus==='none'&&svc.siteUrl==='https://komendly.com',validPilotRule:()=>true}));
vi.mock('../pipeline',()=>({activeStanding:stub.policy}));
vi.mock('@/lib/ads/abuse',()=>({hashIdentity:()=> 'test',rateLimit:stub.throttle}));
import {POST} from '@/app/api/ads/inbound/site/route';
import {siteQuestionMode, submitSiteQuestion} from '../site-question-server';
const example={id:'c2737791-78fd-4402-a361-644db63c3a8a',email:'visitor@example.invalid',consent:true,question:'Can I buy a pack without a subscription?'};
const sandbox='http://127.0.0.1:49276';
const key='test-only-never-used-except-in-unit-tests';
const visitor={id:'verified',email:example.email,emailVerifiedAt:new Date(100)};
const desk={ownerId:'owner',adsPlan:'trial',subscriptionStatus:'none',growthService:{status:'active',briefConfirmedAt:new Date(100),siteUrl:'https://komendly.com',inboundKeyVersion:1}};
function request(origin=sandbox, body:unknown=example) {
  return new Request('http://localhost:49276/api/ads/inbound/site',{method:'POST',headers:{origin,host:'127.0.0.1:49276','content-type':'application/json'},body:JSON.stringify(body)});
}
beforeEach(()=>{
  vi.resetAllMocks();
  vi.stubEnv('DATABASE_URL','postgres://127.0.0.1:49781/test');
  vi.stubEnv('KOMENDLY_PRICING_INQUIRIES','practice');vi.stubEnv('KOMENDLY_INQUIRY_WORKSPACE_ID','desk');vi.stubEnv('KOMENDLY_SITE_SIGNING_SECRET',key);
  stub.find.mockResolvedValue(desk);stub.ingest.mockResolvedValue({status:'accepted',mode:'test'});stub.throttle.mockResolvedValue(true);
  stub.policy.mockResolvedValue({approvedByUserId:'owner',approvedAt:new Date(200),expiresAt:new Date(Date.now()+86400000)});stub.flag.mockResolvedValue({enabled:true});
});
afterEach(()=>vi.unstubAllEnvs());
it('supports Next loopback URL normalization, never discloses routing or sends live in practice',async()=>{
  const res=await POST(request());expect(res.status).toBe(200);expect(await res.json()).toEqual({ok:true,practice:true});
  expect(stub.ingest.mock.calls[0][2]).toMatchObject({source:'web_form',test:true,consent:'inquiry',email:example.email});
});
it('rejects other origins, silent opt-ins, routing fields and oversized posts', async()=>{
  expect((await POST(request('https://foreign.invalid'))).status).toBe(403);
  expect((await POST(request('http://localhost:49276'))).status).toBe(403);
  for(const patch of [{consent:false},{source:'web_form'},{test:false},{workspaceId:'wrong'},{email:''}])expect((await POST(request(sandbox,{...example,...patch}))).status).toBe(422);
  expect((await POST(request(sandbox,{...example,question:'X'.repeat(8200)}))).status).toBe(413);
  expect(stub.ingest).not.toHaveBeenCalled();
});
it('refuses practice on remote storage and defaults to closed',()=>{
  vi.stubEnv('DATABASE_URL','postgres://example.invalid:49781/test');expect(siteQuestionMode()).toBeNull();
  vi.stubEnv('KOMENDLY_PRICING_INQUIRIES',undefined);expect(siteQuestionMode()).toBeNull();
});
it('checks active plan, office pause, owner, switch and rate limit before recording live questions',async()=>{
  vi.stubEnv('KOMENDLY_PRICING_INQUIRIES','enabled');vi.stubEnv('VERCEL_ENV','production');
  const submit=()=>submitSiteQuestion(example,'127.0.0.1',visitor);
  for (const user of [null,{...visitor,emailVerifiedAt:null},{...visitor,email:'other@example.invalid'},{...visitor,id:'owner'}]) await expect(submitSiteQuestion(example,'127.0.0.1',user)).rejects.toMatchObject({status:503});
  for(const change of [{adsPlan:'starter'},{subscriptionStatus:'past_due'},{growthService:{...desk.growthService,status:'paused'}},{growthService:{...desk.growthService,siteUrl:'https://komendly.com.other.invalid'}}]){
    stub.find.mockResolvedValueOnce({...desk,...change});await expect(submit()).rejects.toMatchObject({status:503});
  }
  stub.policy.mockResolvedValueOnce(null);await expect(submit()).rejects.toMatchObject({status:503});
  stub.flag.mockResolvedValueOnce(null);await expect(submit()).rejects.toMatchObject({status:503});
  stub.throttle.mockResolvedValueOnce(false);await expect(submit()).rejects.toMatchObject({status:429});
  expect(stub.ingest).not.toHaveBeenCalled();
});
it('signs the exact body and keeps a retry ID stable only for unchanged messages',async()=>{
  vi.stubEnv('KOMENDLY_PRICING_INQUIRIES','enabled');vi.stubEnv('VERCEL_ENV','production');
  stub.ingest.mockResolvedValue({status:'accepted',mode:'live'});
  await submitSiteQuestion(example,'127.0.0.1',visitor);await submitSiteQuestion(example,'127.0.0.1',visitor);await submitSiteQuestion({...example,question:'Is there an annual plan?'},'127.0.0.1',visitor);
  const [ws,,body,now,sig]=stub.ingest.mock.calls[0];
  expect(sig).toBe(`${now}.${createHmac('sha256',key).update(JSON.stringify(['site-v1',ws,String(now),body])).digest('hex')}`);
  expect(body.test).toBe(false);expect(body.id).toBe(stub.ingest.mock.calls[1][2].id);expect(body.id).not.toBe(stub.ingest.mock.calls[2][2].id);
});
