'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowUpRight, Check, Circle, ExternalLink, Loader2, Megaphone, MessagesSquare, MousePointerClick, ShoppingBag } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { SetupView } from '@/lib/ads/meta/setup-server';
import type { PublishGoal } from '@/lib/ads/meta/core/publish';
import type { MetaOkStatus } from './meta-steps/types';
import { adSetPlan, countryFromLocale, fromMinorUnits, GOAL_OPTIONS, META_COUNTRIES, suggestedDailyBudget } from '@/lib/ads/meta/publish-options';
import { campaignBudget, campaignSteps, type Stage } from '@/lib/ads/meta/wizard';
import { moneyMinor } from '@/lib/ads/running/limit';
import { ADS_MANAGER_URL, launchGuideSteps } from '@/lib/ads/launch-guide';
import { MetaAccountPicker } from './meta-account-picker';
import { PickAdsStep } from './meta-steps/pick-ads';
import { AdPreview } from './meta-steps/ad-preview';
import { MetaPublishStatus } from './meta-publish-status';
import { Coach, Locations, Navigation, Spending, Trail, countryNames } from './meta-steps/guide';
import './meta-setup.css';

const choices = [
  {id:'sales',label:'Sell more products',detail:'Get shoppers to your online store.',Icon:ShoppingBag},
  {id:'leads',label:'Find new customers',detail:'Invite people to book or ask for a quote.',Icon:MessagesSquare},
  {id:'traffic',label:'Get website visits',detail:'Bring people to a page you want them to see.',Icon:MousePointerClick},
  {id:'awareness',label:'Build awareness',detail:'Introduce your brand to more people.',Icon:Megaphone},
] as const;

function makeReturnUrl(goal:PublishGoal|null,locations:string[]) {
  const next='/ads/meta?'+new URLSearchParams({goal:goal??'',locations:locations.join(',')});
  return '/api/ads/meta/connect?flow=redirect&next='+encodeURIComponent(next);
}

export function MetaSetup({initial:view}:{initial:SetupView}) {
  const router=useRouter();
  const connected=view.state==='connected'?view:null;
  const direct=!!connected||view.state==='connect'||view.state==='retry';
  const [manual,setManual]=useState(!direct);
  const steps=campaignSteps(!manual);
  const [stage,setStage]=useState<Stage>('Goal');
  const [goal,chooseGoal]=useState<PublishGoal|null>(null);
  const [countries,setCountries]=useState<string[]>([]);
  const [account,setAccount]=useState(connected?.account??'');
  const [page,setPage]=useState(connected?.page??'');
  const [saved,setSaved]=useState({account:connected?.account,page:connected?.page});
  const [run,setRun]=useState(connected?.packs[0]?.id??'');
  const [status,setStatus]=useState<MetaOkStatus|null>(null);
  const [selected,setSelected]=useState<string[]>([]);
  const [daily,setDaily]=useState('');
  const [monthly,setMonthly]=useState<string>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [submission,setSubmission]=useState<string>();
  const [reload,refresh]=useState(0);
  const [approve,setApprove]=useState(false);
  const [editing,edit]=useState(false);
  const heading=useRef<HTMLHeadingElement>(null);
  const sent=useRef(false);
  const ownerAccount=connected?.adAccounts.find(a=>a.id===account);
  const ownerPage=connected?.pages.find(p=>p.id===page);
  const ready=!!ownerAccount?.readiness.ok&&!!ownerPage;
  const stored=ready&&saved.account===account&&saved.page===page;
  const currency=manual?'USD':ownerAccount?.currency||'USD';
  const money=(n:number)=>moneyMinor(n,currency);
  const limit=connected?.limit;
  const ads=status?.ads.filter(a=>a.eligible&&selected.includes(a.id))??[];
  const groups=adSetPlan(ads,status?.ratios??[]);
  const plan=campaignBudget(daily,manual?1:groups.length,currency,monthly);
  const live=!!status?.canActivate&&!manual;
  const goalLabel=GOAL_OPTIONS.find(o=>o.value===goal)?.label;
  const connect=makeReturnUrl(goal,countries);
  const canPick=!!status&&ads.length>0&&ads.length<=50&&groups.length>0;
  const validBudget=plan.ok&&(manual||plan.limit.ok);
  const noDirect=view.state==='member'?'Your workspace owner manages the Meta connection.':view.state==='upgrade'?'Direct publishing requires a paid ad plan.':'Direct publishing isn’t available in this workspace.';

  useEffect(()=>{
    const params=new URLSearchParams(location.search);
    const returning=choices.find(c=>c.id===params.get('goal'));
    const locations=Array.from(new Set((params.get('locations')??'').split(',').filter(c=>META_COUNTRIES.some(m=>m.code===c)))).slice(0,25);
    if(returning&&locations.length&&direct){chooseGoal(returning.id);setCountries(locations);setStage('Account');}
    else setCountries([countryFromLocale(navigator.language)]);
  },[direct]);

  function go(to:Stage){
    setStage(to);setApprove(false);setError('');
    requestAnimationFrame(()=>{heading.current?.focus({preventScroll:true});document.getElementById('meta-guide')?.scrollIntoView({block:'start'});});
  }
  function changeAccount(id:string){setAccount(id);setMonthly(undefined);setDaily('');setStatus(null);setError('');}
  function changePack(id:string){setRun(id);setSelected([]);setStatus(null);setError('');}
  useEffect(()=>{
    if(!run||manual||!stored||(stage!=='Ads'&&stage!=='Status'))return;
    const ac=new AbortController();let timer:ReturnType<typeof setTimeout>;
    const load=async()=>{
      try {
        const r=await fetch(`/api/ads/meta/status?runId=${encodeURIComponent(run)}`,{cache:'no-store',signal:ac.signal});
        if(!r.ok)throw Error();
        const data:MetaOkStatus=await r.json();
        if(ac.signal.aborted)return;
        if(data.access!=='ok'||!data.connected||data.selection?.pageId!==page||data.selection?.adAccountId?.replace(/^act_/,'')!==account.replace(/^act_/,''))throw Error();
        setStatus(data);setError('');
        if(stage==='Status'&&(data.ads.some(a=>a.publishes.some(p=>p.status==='pending'))||data.campaigns.some(c=>c.activation==='activating')))timer=setTimeout(load,4000);
      }catch{if(!ac.signal.aborted){setStatus(null);setError('Couldn’t refresh the pack. Verify the account connection and try again.');}}
    };
    void load();return()=>{ac.abort();clearTimeout(timer);};
  },[run,manual,stored,stage,reload,page,account]);

  async function next(){
    if(busy||sent.current||!enabled)return;
    if(stage==='Account'&&!stored){
      if(!connected||connected.managed||!ready)return;
      setBusy(true);setError('');
      try{
        const res=await fetch('/api/ads/meta/selection',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({adAccountId:account,pageId:page})});
        if(!res.ok){setError((await res.json().catch(()=>null))?.error??'Could not save your account. Please try again.');return;}
        setSaved({account,page});setStatus(null);setSelected([]);edit(false);go('Ads');return;
      }catch{setError('Check your connection and try saving again.');return;}finally{setBusy(false);}
    }
    if(stage==='Review'){
      if(manual||!stored||!approve||!canPick||!goal||!countries.length||!plan.ok||!plan.limit.ok)return;
      sent.current=true;setBusy(true);setError('');
      try {
        const res=await fetch('/api/ads/meta/publish',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({runId:run,adIds:ads.map(a=>a.id),adAccountId:account,pageId:page,countries,budget:plan.perSet,monthlyLimit:plan.limit.minor,goal})});
        if(res.status===202){setSubmission((await res.json()).jobId);setStatus(null);go('Status');return;}
        if(res.status>=400&&res.status<500){sent.current=false;setApprove(false);setError((await res.json().catch(()=>null))?.error??'Check your settings before trying again.');return;}
        throw Error();
      }catch{setError('We couldn’t confirm submission. Check Running ads before trying again.');}finally{setBusy(false);}
      return;
    }
    if(stage==='Ads'&&!daily){setDaily(String(suggestedDailyBudget(currency)??''));}
    if(stage==='Ads'&&monthly===undefined&&limit?.currency===currency)setMonthly(String(fromMinorUnits(limit.monthlyLimitMinor,currency)));
    if(editing&&stage!=='Ads'){edit(false);go('Review');return;}
    edit(false);go(steps[steps.indexOf(stage)+1]!);
  }

  const copy:Record<Stage,[string,string,string]>={
    Goal:['What should your ads do?', 'Choose one goal for Facebook and Instagram.', goal==='sales'?"Choose sales for an online store. Meta will look for link clicks, not confirmed purchases.":goal==='traffic'?"Choose visits if you want people to explore a menu, read a story or see your work.":goal==='awareness'?"Choose awareness when getting seen matters more than a click.":"If you take bookings, choose “Find new customers.” For an online store, choose sales."],
    Audience:['Where are your customers?', 'Pick the countries where you can sell or provide your service.', 'Start with places you already serve. If you only ship to one country, you only need one.'],
    Account:[connected?'Which business is this for?':'Connect your Meta account',connected?'Meta bills the ad account. People see your Facebook Page on the ad.':'Use the Facebook login that manages your ad account and business Page.', 'Connecting gives Ozzy access to your ads. Nothing starts or spends money here.'],
    Ads:['Which ads should people see?', 'Choose the designs you want to include.', 'Pick a few different ideas to see what resonates. Ads in the same placement group share one budget.'],
    Budget:['What’s your daily budget?', 'Set the average for the whole campaign. Meta may spend more on some days.',manual?'Use this as a guide in Ads Manager. Nothing you enter here will change your account.':groups.length===2?'Feed and Stories need separate ad sets. I’ll split your total evenly, not double it.':'This is an average, not a hard cap. Meta bills you directly. The monthly limit covers all ads Komendly runs for this workspace.'],
    Review:[manual?'Your Meta campaign plan':live?'Ready to start your ads?':'Ready to create paused ads?',manual?'Use this plan when you post in Meta Ads Manager. Nothing has been published.':live?'Check the numbers carefully. Meta can start charging once the ads run.':'Nothing will spend until you turn the campaign on in Meta.', manual?'Keep this page open in one tab and Ads Manager in another. “Walk me through posting” shows each click.':'Review each choice. You can go back and edit anything before publishing.'],
    Status:['Campaign status','Your request was submitted to Komendly.','Check delivery and spending in Running ads. You can request a pause there.'],
  };
  const [title,summary,tip]=copy[stage];
  const enabled=stage==='Goal'?!!goal:stage==='Audience'?!!countries.length:stage==='Account'?ready&&(stored||!connected?.managed):stage==='Ads'?canPick:stage==='Budget'?validBudget:approve&&validBudget&&canPick&&stored&&!sent.current;
  const currentRows=status?.ads.flatMap(a=>a.publishes).filter(p=>p.jobId===submission)??[];
  const caption=stage==='Review'?(live?'Run ads now':'Create paused ads'):stage==='Account'&&!stored?'Save and continue':editing&&stage!=='Ads'?'Return to review':stage==='Budget'?'Review plan':'Continue';
  const review:[Stage,string][]=[['Goal',goalLabel??''],['Audience',countryNames(countries)]];
  if(!manual)review.push(['Account',`${ownerAccount?.name} / ${ownerPage?.name}`],['Ads',`${ads.length} selected · ${groups.map(g=>g.label).join(' and ')}`]);
  if(plan.ok)review.push(['Budget',`${money(plan.amount)} a day on average · ${money(plan.estimate)} over 30 days`]);
  const back=steps.indexOf(stage)>0?()=>{if(editing){edit(false);if(stage==='Account'&&!stored){setAccount(saved.account??'');setPage(saved.page??'');go('Ads');}else go('Review');}else go(steps[steps.indexOf(stage)-1]!);}:undefined;
  return <main id="meta-guide" className="meta-journey">
    <header className="flex items-center justify-between gap-4 text-sm"><div className="min-w-0 truncate"><span className="font-medium">Meta ads</span><span className="ml-3 border-l pl-3 text-muted-foreground">{view.workspace}</span></div>
      {'packs' in view&&<Link className="flex shrink-0 items-center gap-1" href="/ads/running">Running ads <ArrowUpRight size={16}/></Link>}
    </header>
    <Trail steps={steps} step={stage} locked={busy||stage==='Status'} go={s=>{edit(false);go(s);}}/>
    <div key={stage} className="stage">
      <div className="min-w-0">
        <h1 className="question font-display" ref={heading} tabIndex={-1}>{title}</h1><p className="context">{summary}</p>
        {stage==='Goal'&&<div className="space-y-3" role="group" aria-label="Campaign goal">{choices.map(({id,label,detail,Icon})=><button className="choice" key={id} onClick={()=>chooseGoal(id)} aria-pressed={goal===id}>
          <span className="motif"><Icon size={22}/></span><span className="flex-1"><span className="block font-medium">{label}</span><span className="mt-0.5 block text-sm text-muted-foreground">{detail}</span></span>
          {goal===id?<Check className="size-5 text-primary"/>:<Circle className="size-5 text-muted-foreground"/>}
        </button>)}</div>}
        {stage==='Audience'&&<Locations codes={countries} set={setCountries}/>}
        {stage==='Account'&&<div className="space-y-5">
          {!connected&&<>
            {view.state==='retry'&&<p role="alert">Meta didn’t return your accounts. <button className="inline-action" onClick={()=>router.refresh()}>Try again</button></p>}
            {(view.state==='connect'||(view.state==='retry'&&view.reconnect))&&<Button size="lg" asChild><a href={connect}>Continue with Facebook <ExternalLink/></a></Button>}
            <button className="inline-action block" onClick={()=>{setManual(true);edit(false);go('Budget');}}>Plan without connecting</button>
          </>}
          {connected&&<>
            <fieldset disabled={busy||connected.managed}><MetaAccountPicker adAccounts={connected.adAccounts} pages={connected.pages} adAccountId={account} pageId={page} onAdAccount={changeAccount} onPage={v=>{setPage(v);setError('');}}/></fieldset>
            {stored&&<p className="flex items-center gap-2 text-sm"><Check size={17}/>Saved to this workspace</p>}
            {(!connected.adAccounts.length||!connected.pages.length)&&<p>Grant access to both an ad account and a Facebook Page. {connected.managed?'Ask support to check the connection.':<a href={connect}>Check permissions</a>}</p>}
            {ownerAccount?.readiness.issues.map(i=><p key={i.code}>{i.text} <a href={i.fixUrl} target="_blank" rel="noreferrer">{i.fixLabel}</a></p>)}
            <button className="inline-action text-sm" onClick={()=>router.refresh()}>Refresh accounts</button>
          </>}
        </div>}
        {stage==='Ads'&&connected&&<div className="space-y-5">
          {connected.packs.length===0?<><p>Your ads will appear here after they pass review.</p><Button asChild><Link href="/ads/start">Make an ad pack</Link></Button></>:<>
            <label className="block text-sm">Ad pack<select className="mt-1 block min-h-11 w-full rounded-lg border border-border bg-background px-3 text-foreground" value={run} onChange={e=>changePack(e.target.value)}>{connected.packs.map(p=><option key={p.id} value={p.id}>{p.site} ({p.date})</option>)}</select></label>
            {status?<PickAdsStep ads={status.ads} selected={selected} onChange={setSelected}/>:!error&&<p role="status">Loading previews…</p>}
            {ads.length>50&&<p>Choose up to 50 ads at once.</p>}
          </>}
        </div>}
        {stage==='Budget'&&<Spending currency={currency} daily={daily} monthly={monthly??(plan.ok?plan.suggested:'')} update={setDaily} setMonthly={setMonthly} plan={plan} manual={manual} limitText={limit?`Saved limit: ${moneyMinor(limit.monthlyLimitMinor,limit.currency)}.`:'This applies to the entire workspace.'}/>}
        {stage==='Review'&&<div className="space-y-5"><dl>{review.map(([s,v])=><div key={s} className="recap"><div><dt>{s}</dt><dd>{v}</dd></div><button aria-label={`Edit ${s}`} disabled={busy} onClick={()=>{edit(true);go(s);}}>Edit</button></div>)}</dl>
          {manual?<>
            <p className="text-sm text-muted-foreground">{direct?'You chose to plan without connecting.':noDirect} Download your designs, then choose {goalLabel} in Meta Ads Manager.</p>
            <div className="flex flex-wrap items-center gap-4"><Button asChild><Link href="/dashboard/library">Get my ads</Link></Button><a href={ADS_MANAGER_URL} target="_blank" rel="noreferrer">Open Ads Manager</a></div>
            <details className="space-y-3 text-sm"><summary className="cursor-pointer">Walk me through posting</summary><ol className="list-decimal space-y-3 pl-5">{launchGuideSteps({goal}).map(s=><li key={s.title}><strong>{s.title}.</strong> {s.id==='budget'?`Use your ${money(plan.ok?plan.amount:0)} daily plan across all ad sets. Check your audience and total before confirming.`:s.text}</li>)}</ol></details>
            {view.state==='upgrade'&&<Link href="/pricing">Compare publishing plans</Link>}
          </>:plan.ok&&plan.limit.ok&&<>
            <p className="text-sm">{money(plan.perSet)} per ad set per day on average. Meta bills separately and may spend more on some days. Workspace monthly limit: {money(plan.limit.minor)}. Reported spending can lag.</p>
            {plan.pausesEarly&&<p className="text-sm text-primary">Your 30-day estimate is above the monthly limit, so the ads will pause early unless you change one of them.</p>}
            {(goal==='sales'||goal==='leads')&&<p className="text-sm text-muted-foreground">This setup optimizes for link clicks, not confirmed {goal==='sales'?'purchases':'leads'}.</p>}
            <label className="flex cursor-pointer items-start gap-3 font-medium"><input type="checkbox" disabled={busy} className="mt-1 size-5 shrink-0 accent-primary" checked={approve} onChange={e=>setApprove(e.target.checked)}/>{live?`I approve running these ads at ${money(plan.amount)} a day on average.`:'Create these ads paused. I’ll turn them on myself in Meta.'}</label>
          </>}
        </div>}
        {stage==='Status'&&(status?<div className="space-y-5">
          <p role="status">{currentRows.length===0?'Waiting for Meta to report the results.':currentRows.some(r=>r.status==='pending')?'Ozzy is creating your ads in Meta.':currentRows.every(r=>r.status==='failed')?'Meta could not create your ads.':live?'Check Running ads to confirm delivery and spending.':'The ads created by Meta are paused. Check them in Ads Manager.'}</p>
          <MetaPublishStatus ads={status.ads.map(a=>({...a,publishes:a.publishes.filter(p=>p.jobId===submission)}))} campaigns={status.campaigns}/>
          <div className="flex flex-wrap items-center gap-4"><Button asChild><Link href="/ads/running">View running ads</Link></Button><button className="inline-action" onClick={()=>refresh(v=>v+1)}>Refresh status</button></div>
        </div>:!error&&<Loader2 className="motion-safe:animate-spin"/>)}
        {error&&<p className="mt-4 text-sm" role="alert">{error} {(stage==='Ads'||stage==='Status')&&<button className="inline-action" onClick={()=>refresh(v=>v+1)}>Retry</button>}</p>}
        {stage!=='Status'&&(stage==='Review'&&manual||stage==='Account'&&!connected?<div className="guide-actions"><Button variant="ghost" onClick={back}>Back</Button></div>:<Navigation back={back} next={next} title={caption} busy={busy} enabled={enabled} live={stage==='Review'}/>)}
        {stage==='Goal'&&manual&&<p className="mt-5 text-sm text-muted-foreground">Planning mode. {direct?<button className="inline-action" onClick={()=>setManual(false)}>Include Meta setup</button>:noDirect}</p>}
      </div>
      {stage==='Review'&&!manual&&status&&ownerPage?<AdPreview ads={ads} ratios={status.ratios} pageName={ownerPage.name} landingHost={status.landingHost}/>:<Coach step={stage} tip={tip}/>}
    </div>
  </main>;
}
