import { expect,it,vi } from 'vitest';
const p=vi.hoisted(()=>({close:vi.fn(),listAdAccounts:vi.fn(),listPages:vi.fn()}));
vi.mock('../connection',()=>({publisherForWorkspace:async()=>p}));
import {checkWorkspaceAssets, requireSetupOwner, customerAccount} from '../setup-server';
import {SELF_AD_ACCOUNT} from '@/lib/exec/komendly-self';

it('the owner of an ordinary customer workspace does not need to be a platform admin',()=>{
  expect(()=>requireSetupOwner({ownerId:'owner'},'owner')).not.toThrow();
  expect(()=>requireSetupOwner({ownerId:'owner'},'other')).toThrow('workspace owner');
});
it('accepts only assets returned by that connection and closes the provider session',async()=>{
  p.listAdAccounts.mockResolvedValue([{id:'act_234',name:'Store'},{id:'act_123',status:2},SELF_AD_ACCOUNT]);
  p.listPages.mockResolvedValue([{id:'3',name:'Store page'}]);
  await expect(checkWorkspaceAssets('w',{adAccountId:'234',pageId:'3'})).resolves.toBeUndefined();
  for(const [adAccountId,pageId] of [['234','9'],['act_123','3'],['432','3'],[SELF_AD_ACCOUNT.id,'3']]){
    await expect(checkWorkspaceAssets('w',{adAccountId:adAccountId!,pageId:pageId!})).rejects.toThrow();
  }
  expect(customerAccount(SELF_AD_ACCOUNT.id.replace('act_','0'))).toBe(false);
  expect(p.close).toHaveBeenCalledTimes(4);
});
