import type { AdsWorkspace } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { AdsHttpError, getOrCreateWorkspace, requireUser } from '@/lib/ads/workspace';
import { shopifyBillingFor } from '@/lib/shopify/billing-mode';
import { SELF_AD_ACCOUNT } from '@/lib/exec/komendly-self';
import { metaAccess, metaActivateEnabled } from './access';
import { metaAppConfig, metaTokenKey } from './config';
import { publisherForWorkspace } from './connection';
import { accountReadiness } from './readiness';
import { landingHostOf } from './publish-options';
import { loadLimit } from '../running/db';

// Customer setup never grants access to Komendly's own acquisition account.
export function customerAccount(id: string) {
  const digits = id.replace(/^act_/, '');
  return /^\d+$/.test(digits) && `act_${digits.replace(/^0+/, '')}` !== SELF_AD_ACCOUNT.id;
}

export function requireSetupOwner(ws: Pick<AdsWorkspace,'ownerId'>, userId: string) {
  if (ws.ownerId !== userId) throw new AdsHttpError(403,'owner_only','Ask your workspace owner to manage Meta ads.');
}

export async function workspaceAssets(workspaceId: string) {
  const publisher = await publisherForWorkspace(workspaceId);
  try {
    const signal = AbortSignal.timeout(9000);
    const [accounts, pages] = await Promise.all([publisher.listAdAccounts(signal), publisher.listPages(signal)]);
    return { adAccounts: accounts.filter(a => customerAccount(a.id)).map(a=>({id:a.id,name:a.name,currency:a.currency,readiness:accountReadiness(a,pages)})),
      pages: pages.map(p=>({id:p.id,name:p.name})) };
  } finally { await publisher.close?.(); }
}

export async function checkWorkspaceAssets(workspaceId:string, selection:{adAccountId:string;pageId:string}) {
  if (!customerAccount(selection.adAccountId)) throw new AdsHttpError(403,'reserved_account','Select your own business ad account.');
  const {adAccounts,pages} = await workspaceAssets(workspaceId);
  const account = adAccounts.find(a=>a.id.replace(/^act_/,'')===selection.adAccountId.replace(/^act_/,''));
  if (!account || !pages.some(p=>p.id===selection.pageId)) throw new AdsHttpError(409,'selection_changed','Check your Meta permissions and choose the account and Page again.');
  if (!account.readiness.ok) throw new AdsHttpError(409,'not_ready',account.readiness.issues[0]?.text ?? 'Check this ad account in Meta.');
}

export async function metaSetup() {
  const user = await requireUser();
  const ws = await getOrCreateWorkspace(user);
  const base = {workspace:ws.name};
  if (ws.suspendedAt || await shopifyBillingFor({userId:user.id})) return {...base, state:'unavailable' as const};
  if (ws.ownerId !== user.id) return {...base,state:'member' as const};
  const access = await metaAccess(ws);
  if (access !== 'ok') return {...base,state:access};
  const [conn,runs,limit,canActivate] = await Promise.all([
    prisma.metaConnection.findUnique({where:{workspaceId:ws.id},select:{viaPartner:true,adAccountId:true,pageId:true}}),
    prisma.adRun.findMany({where:{workspaceId:ws.id,status:{in:['completed','partial']},ads:{some:{workspaceId:ws.id,status:'ready',qcReport:{path:['pass'],equals:true}}}},select:{id:true,url:true,createdAt:true},orderBy:{createdAt:'desc'},take:12}),
    loadLimit(ws.id),metaActivateEnabled(ws),
  ]);
  const paid = {...base,canActivate,limit,packs:runs.map(r=>({id:r.id,site:landingHostOf(r.url)??'Ad pack',date:r.createdAt.toISOString().slice(0,10)}))};
  let configured=true;
  try {metaAppConfig();metaTokenKey();} catch {configured=false;}
  if (!conn) return {...paid,state:configured?'connect' as const:'not-configured' as const};
  try {
    const choices=await workspaceAssets(ws.id);
    const account=choices.adAccounts.find(a=>a.id.replace(/^act_/,'')===conn.adAccountId?.replace(/^act_/,''));
    const page=choices.pages.find(p=>p.id===conn.pageId);
    return {...paid,state:'connected' as const,...choices,managed:conn.viaPartner,account:account?.id??'',page:page?.id??''};
  } catch {
    return {...paid,state:'retry' as const,reconnect:configured&&!conn.viaPartner};
  }
}
export type SetupView = Awaited<ReturnType<typeof metaSetup>>;
