import { beforeEach, describe, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({ bound:vi.fn(), member:vi.fn(), primary:vi.fn(), cookie:vi.fn() }));
vi.mock('@/lib/agent-keys/binding',()=>({boundWorkspaceId:m.bound}));
vi.mock('@/lib/auth',()=>({getCookieUser:m.cookie,getCurrentUser:async()=>({id:'owner'})}));
vi.mock('@/lib/prisma',()=>({prisma:{adsWorkspaceMember:{findUnique:m.member,findFirst:m.primary}}}));
import {requireDeskAccess} from '../desk-access';
const req = (q:string) => new Request(`https://example.invalid/api/ads/growth?${q}`);
const member = {role:'owner',workspace:{id:'desk',ownerId:'owner',suspendedAt:null}};
beforeEach(()=>{
  vi.resetAllMocks();m.member.mockResolvedValue(member);m.bound.mockResolvedValue(null);m.cookie.mockResolvedValue({id:'owner'});
});
describe('separate desk links',()=>{
  it('checks membership on each request including an owner write',async()=>{
    expect((await requireDeskAccess(req('workspace=desk'),{human:true})).workspace.id).toBe('desk');
    expect(m.member).toHaveBeenCalledWith(expect.objectContaining({where:{workspaceId_userId:{workspaceId:'desk',userId:'owner'}}}));
    m.member.mockResolvedValueOnce(null);
    await expect(requireDeskAccess(req('workspace=desk'))).rejects.toMatchObject({status:403});
    expect(m.primary).not.toHaveBeenCalled();
  });
  it.each(['workspace=','workspace=a&workspace=b','workspace=%2Fbad'])('does not fall back for %s',async query=>{
    await expect(requireDeskAccess(req(query))).rejects.toHaveProperty('status');
    expect(m.primary).not.toHaveBeenCalled();
  });
  it('cannot redirect a bound key to another membership or act without a human session',async()=>{
    m.bound.mockResolvedValue('primary');
    await expect(requireDeskAccess(req('workspace=desk'))).rejects.toMatchObject({status:403});
    m.cookie.mockResolvedValue(null);
    await expect(requireDeskAccess(req('workspace=primary'),{human:true})).rejects.toMatchObject({status:403});
    expect(m.member).not.toHaveBeenCalled();
  });
  it.each([{...member,role:'member'},{...member,workspace:{...member.workspace,ownerId:'other'}},{...member,workspace:{...member.workspace,suspendedAt:new Date()}}])('rejects inactive or non-owner access',async row=>{
    m.member.mockResolvedValue(row);
    await expect(requireDeskAccess(req('workspace=desk'))).rejects.toMatchObject({status:403});
  });
});
