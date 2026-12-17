'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import type { SetupView } from '@/lib/ads/meta/setup-server';
import { formatMoney, fromMinorUnits, toMinorUnits } from '@/lib/ads/meta/publish-options';
import { launchGuideSteps, ADS_MANAGER_URL } from '@/lib/ads/launch-guide';
import { MetaAccountPicker } from './meta-account-picker';
import { MetaPublishDialog } from './meta-publish-dialog';

const connectUrl = '/api/ads/meta/connect?flow=redirect&next=%2Fads%2Fmeta';
const linkStyle = 'font-medium text-primary underline underline-offset-4 focus-visible:outline-2';
const subheading = 'font-display text-2xl font-medium';
const panel = 'space-y-4 rounded-2xl border border-border bg-card p-5 text-card-foreground sm:p-6';

function ManualGuide() {
  return <details className="space-y-4 text-sm">
    <summary className="cursor-pointer py-2 font-medium focus-visible:outline-2">How to post ads yourself</summary>
    <ol className="list-decimal space-y-3 pl-5">{launchGuideSteps().map(step => <li key={step.title}><strong>{step.title}.</strong> {step.text}</li>)}</ol>
    <a className={linkStyle} href={ADS_MANAGER_URL} target="_blank" rel="noreferrer">Open Meta Ads Manager</a>
  </details>;
}

export function MetaSetup({ initial: view }: { initial: SetupView }) {
  const router=useRouter();
  const connected=view.state==='connected'?view:null;
  const [account,setAccount]=useState(connected?.account??'');
  const [page,setPage]=useState(connected?.page??'');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [run,setRun]=useState('packs' in view ? view.packs[0]?.id : undefined);
  const selected=connected?.adAccounts.find(a=>a.id===account);
  const selectedPage=connected?.pages.find(p=>p.id===page);
  const ready=!!selected?.readiness.ok && !!selectedPage;
  const saved=ready && account===connected?.account && page===connected.page;
  const currency=selected?.currency??'USD';
  const [daily,setDaily]=useState('');
  const amount=Number(daily);
  const valid=/^\d+(\.\d{1,2})?$/.test(daily) && amount>0 && toMinorUnits(amount,currency)<=100000000 && fromMinorUnits(toMinorUnits(amount,currency),currency)===amount;
  const limit='limit' in view ? view.limit : null;
  async function save() {
    setBusy(true);setError('');
    try {
      const res=await fetch('/api/ads/meta/selection',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({adAccountId:account,pageId:page})});
      if(!res.ok){setError((await res.json().catch(()=>null))?.error??'Could not save your selection. Please try again.');return;}
      router.refresh();
    } catch {setError('Check your connection and try again.');} finally {setBusy(false);}
  }
  return <main className="mx-auto w-full max-w-3xl space-y-5 px-4 py-6 text-[15px] sm:px-6 sm:py-10">
    <header className="space-y-2">
      <h1 className="font-display text-4xl font-medium">Meta ads</h1>
      <p className="break-words text-muted-foreground">Facebook and Instagram for {view.workspace}</p>
      <p>Connecting your account or planning a budget doesn’t start an ad.</p>
    </header>
    <section aria-labelledby="meta-account" className={panel}>
      <h2 className={subheading} id="meta-account">Your Meta account</h2>
      {view.state==='upgrade' && <>
        <p>On your current plan, download your ads and post them yourself. Paid ad plans also let you connect Meta and publish from Komendly.</p>
        <div className="flex flex-wrap items-center gap-4"><Button asChild><Link href="/dashboard/library">Choose your ads</Link></Button><Link className={linkStyle} href="/pricing">Compare plans</Link></div>
      </>}
      {view.state==='member' && <p>Your workspace owner connects Meta and approves ad spending. You can still plan a budget below.</p>}
      {(view.state==='disabled'||view.state==='unavailable'||view.state==='not-configured') && <p>Direct publishing isn’t available for this workspace right now. You can <Link className={linkStyle} href="/dashboard/library">download your ads</Link> and use Meta Ads Manager.</p>}
      {(view.state==='connect'||(view.state==='retry'&&view.reconnect)) && <>
        <p>Use the Facebook login that manages your ad account and business Page. You’ll return here to choose both.</p>
        <Button asChild><a href={connectUrl}>{view.state==='retry'?'Reconnect Meta':'Connect Meta account'}</a></Button>
      </>}
      {view.state==='retry' && <p role="alert">Meta couldn’t load your accounts. <button className={linkStyle} onClick={()=>router.refresh()}>Try again</button></p>}
      {connected && <>
        <MetaAccountPicker adAccounts={connected.adAccounts} pages={connected.pages} adAccountId={account} pageId={page}
          onAdAccount={v=>{setAccount(v);setDaily('');setError('');}} onPage={v=>{setPage(v);setError('');}} />
        {(!connected.adAccounts.length||!connected.pages.length) && <p>We need access to both an ad account and a Facebook Page. {connected.managed?'Ask support to check your partner connection.':<a className={linkStyle} href={connectUrl}>Check Facebook permissions</a>}</p>}
        {selected?.readiness.issues.map(i=><p key={i.code}>{i.text} <a className={linkStyle} target="_blank" rel="noreferrer" href={i.fixUrl}>{i.fixLabel}</a></p>)}
        {saved ? <p role="status">Account and Page saved. Nothing starts until you confirm the campaign.</p> : !connected.managed && <Button onClick={save} disabled={busy||!ready}>{busy?'Saving…':'Save account and Page'}</Button>}
        {error&&<p role="alert">{error}</p>}
        <button className={linkStyle} onClick={()=>router.refresh()}>Refresh accounts</button>
      </>}
    </section>
    <section aria-labelledby="budget-plan" className={panel}>
      <h2 id="budget-plan" className={subheading}>Plan your budget</h2>
      <div className="space-y-2"><Label htmlFor="average-budget">Average daily budget per ad set ({currency})</Label>
        <Input id="average-budget" className="max-w-48" inputMode="decimal" placeholder="e.g. 10" value={daily} onChange={e=>setDaily(e.target.value.trim())} aria-invalid={!!daily&&!valid} aria-describedby="estimate" />
      </div>
      <p id="estimate" aria-live="polite">{valid?`Over 30 days: ${formatMoney(amount*30,currency)} for one ad set, or ${formatMoney(amount*60,currency)} for two.`: daily?'Enter a positive amount in your account currency.':'Feed and Stories can use separate ad sets, each with its own budget.'}</p>
      {limit && <p>Current workspace monthly limit: {formatMoney(fromMinorUnits(limit.monthlyLimitMinor,limit.currency),limit.currency)}.</p>}
      <p className="text-sm text-muted-foreground">This is a planning estimate, not a hard daily cap. Meta bills you separately and may spend more on some days. Check the combined budget before approving.</p>
    </section>
    {connected && saved && <section aria-labelledby="choose-pack" className={panel}>
      <h2 className={subheading} id="choose-pack">Choose your ad pack</h2>
      {connected.packs.length ? <>
        <Label htmlFor="meta-pack">Ready packs</Label>
        <select id="meta-pack" value={run} onChange={e=>setRun(e.target.value)} className="block min-h-11 w-full rounded-lg border border-border bg-background px-3 text-foreground focus-visible:outline-2">
          {connected.packs.map(p=><option key={p.id} value={p.id}>{p.site} ({p.date})</option>)}
        </select>
        <p>{connected.canActivate?'Review the ads, audience and monthly limit before you decide to run them.':'Ad creation is available in paused mode only.'}</p>
        {run && (!daily||valid) && <MetaPublishDialog key={`${run}:${account}:${page}`} runId={run} draftBudget={{daily,accountId:account,currency,limit}} />}
      </> : <><p>Make a pack first. When your ads pass review, choose which ones to publish here.</p><Button asChild><Link href="/ads/start">Make an ad pack</Link></Button></>}
    </section>}
    {'packs' in view && <Link className={linkStyle} href="/ads/running">View spending and pause ads</Link>}
    <ManualGuide />
  </main>;
}
