import { beforeEach, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import { PILOT_SEND_FLAG } from '../contracts';
import { POST } from '@/app/api/admin/ads/flags/route';

const m = vi.hoisted(() => ({ auth:vi.fn(), ready:vi.fn(), event:vi.fn(), save:vi.fn(), log:vi.fn() }));
vi.mock('@/lib/ads/billing-auth', () => ({ checkAdmin:m.auth }));
vi.mock('@/lib/owner-growth/site-question-server', () => ({ pilotReadyForAdmin:m.ready }));
vi.mock('@/lib/ops/qa/owner-intervention-server', () => ({ recordAdminIntervention:m.log }));
vi.mock('@/lib/prisma', () => {
  const db = {adsFeatureFlag:{upsert:m.save},adsEvent:{findFirst:m.event}};
  return { prisma:{...db, $transaction:(run:(arg:typeof db)=>unknown) => run(db)} };
});
function change(enabled=true,key=PILOT_SEND_FLAG as string) {
  return POST(new NextRequest('https://example.invalid/api/admin/ads/flags',{method:'POST',body:JSON.stringify({key,enabled})}));
}
beforeEach(()=>{
  vi.resetAllMocks(); m.auth.mockResolvedValue({ok:true}); m.ready.mockResolvedValue(true); m.event.mockResolvedValue(null);
});
it('rejects non-admins and platform-wide sending flags',async()=>{
  m.auth.mockResolvedValueOnce({ok:false,response:NextResponse.json({}, {status:403})});
  expect((await change()).status).toBe(403);
  for(const key of ['sys_inquiry_reply','sys_inquiry_followup']) expect((await change(true,key)).status).toBe(400);
  expect(m.save).not.toHaveBeenCalled();
});
it('fails closed without an active rule, on lookup failure and during an emergency stop',async()=>{
  m.ready.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('closed'));
  m.event.mockResolvedValue({name:'ops_emergency_stop'});
  for(let i=0;i<3;i++) expect((await change()).status).toBe(409);
  expect(m.save).not.toHaveBeenCalled();
});
it('audits the dedicated switch and always allows disabling',async()=>{
  expect((await change()).status).toBe(200);
  expect(m.save).toHaveBeenCalledWith(expect.objectContaining({create:{key:PILOT_SEND_FLAG,enabled:true}}));
  expect(m.log).toHaveBeenCalledWith('flag_enable',expect.stringContaining(PILOT_SEND_FLAG));
  m.ready.mockResolvedValue(false);
  expect((await change(false)).status).toBe(200);
  expect(m.ready).toHaveBeenCalledTimes(1);
  expect(m.log).toHaveBeenCalledWith('flag_disable',expect.stringContaining(PILOT_SEND_FLAG));
});
