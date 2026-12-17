'use client';

import Image from 'next/image';
import { useState } from 'react';
import { ArrowLeft, ArrowRight, Check, CircleHelp, LockKeyhole, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { MAX_COUNTRIES, META_COUNTRIES } from '@/lib/ads/meta/publish-options';
import { moneyMinor } from '@/lib/ads/running/limit';
import type { Stage, campaignBudget } from '@/lib/ads/meta/wizard';

const poses: Record<Stage,string>={Goal:'classic-happy',Audience:'explorer-focused',Account:'adventurer-cool',Ads:'creator-focused',Budget:'creator-focused',Review:'joyful-happy',Status:'ascended-happy'};

// Stepped mountain silhouettes and the same pixel scale as the Ozzy artwork.
function Skyline() {
  return <svg aria-hidden="true" viewBox="0 0 176 106" preserveAspectRatio="xMidYMax slice" className="absolute inset-0 size-full" shapeRendering="crispEdges">
    <defs><linearGradient id="dusk" x1="0" x2="0" y1="0" y2="1">
      <stop stopColor="var(--sky)"/><stop offset=".48" stopColor="var(--haze)"/><stop offset=".84" stopColor="var(--sunset)"/>
    </linearGradient></defs>
    <path fill="url(#dusk)" d="M0 0h176v106H0z"/>
    {Array.from({length:51},(_,i)=><rect key={i} x={(i*59+i*i*13)%176} y={(i*31)%64} width=".7" height=".7" opacity={.3+i%5*.15} fill="var(--foreground)"/>)}
    <path fill="var(--primary)" d="M30 30h1v3h2v1h-2v3h-1v-3h-2v-1h2zM140 39h1v3h2v1h-2v3h-1v-3h-2v-1h2zM121 14h1v2h2v1h-2v2h-1v-2h-2v-1h2z"/>
    <path fill="var(--foreground)" d="M139 13h5v2h-4v2h-2v6h2v2h4v1h5v-2h2v3h-3v2h-9v-2h-3v-2h-2v-8h2v-2h3z"/>
    <path fill="var(--sunset)" opacity=".5" d="M0 54h9v-3h14v3h7v2h13v2H0zm116 11h14v-2h10v-4h7v-2h16v2h6v4h7v4h-60zM4 63h20v1H4zm90-8h25v1H94z"/>
    <path fill="var(--ridge)" d="M0 71h6v-4h5v-3h5v3h5v4h4v4h6v-3h5v-3h7v4h5v4h5v4h9v3h44v-2h7v-4h8v-4h6v5h13v-4h5v-4h5v-3h4v-4h7v5h6v3h9v34H0z"/>
    <path fill="var(--sky)" d="M0 72h5v4h11v4h9v4h10v3h15v3h65v-2h18v-3h8v-3h12v-3h10v-6h7v-3h6v36H0z"/>
    <path fill="var(--night)" d="M0 81h12v4h9v4h15v3h24v-3h13v-2h29v2h19v4h15v-2h10v-3h10v-3h11v-4h9v25H0z"/>
    {[[9,65],[20,78],[35,81],[141,81],[158,71],[169,61]].map(([x,y])=><path key={x} fill="var(--night)" transform={`translate(${x} ${y})`} d="M0 0h2v5h2v4H3v2h3v4H4v2h4v3H2v6H0v-6h-6v-3h4v-2h-2v-4h3V9h-1V5h2z"/>)}
  </svg>;
}

export function Coach({step,tip}:{step:Stage;tip:string}) {
  return <aside className="coach" aria-label="A tip from Ozzy">
    <div className="scenery"><Skyline/><Image className="guide-sprite" alt="" src={`/brand/ozzy-${poses[step]}.png`} width={164} height={164} unoptimized priority /></div>
    <div className="advice"><span className="mb-1 block text-sm font-semibold text-primary">Ozzy’s tip</span><p aria-live="polite">{tip}</p></div>
  </aside>;
}

export function Trail({steps,step,go,locked}:{steps:readonly Stage[];step:Stage;go:(s:Stage)=>void;locked:boolean}) {
  const pos=step==='Status'?steps.length:steps.indexOf(step);
  return <nav aria-label="Campaign setup" className="trail"><ol style={{gridTemplateColumns:`repeat(${steps.length}, minmax(0, 1fr))`}}>
    {steps.map((s,i)=><li key={s} aria-current={s===step?'step':undefined}><button type="button" aria-label={s} disabled={locked||i>=pos} onClick={()=>go(s)}>
      <span className="track" data-filled={i<=pos}/><span className="trail-label">{i<pos?<Check className="size-4"/>:null}{s}</span>
    </button></li>)}
  </ol><p className="text-sm text-muted-foreground sm:hidden">{step==='Status'?'Submitted':`Step ${pos+1} of ${steps.length}: ${step}`}</p></nav>;
}

export function Navigation({next,back,title,enabled,busy,live}:{next:()=>void;back?:()=>void;title:string;enabled:boolean;busy:boolean;live:boolean}) {
  return <div className="guide-actions">
    {back?<Button variant="ghost" onClick={back} disabled={busy}><ArrowLeft/>Back</Button>:<span className="flex items-center gap-2 text-sm text-muted-foreground"><LockKeyhole className="size-4"/>No spend during setup</span>}
    <Button size="lg" onClick={next} disabled={busy||!enabled} className="min-h-12 min-w-36 px-6 text-base">{busy?'One moment…':title}{!live&&<ArrowRight/>}</Button>
  </div>;
}

const countryName=(code:string)=>META_COUNTRIES.find(c=>c.code===code)?.name??code;
export const countryNames=(codes:string[])=>codes.map(countryName).join(', ');
export function Locations({codes,set}:{codes:string[];set:(v:string[])=>void}) {
  const [search,change]=useState('');
  const options=META_COUNTRIES.filter(c=>!codes.includes(c.code)&&`${c.name} ${c.code}`.toLowerCase().includes(search.trim().toLowerCase()));
  return <div className="space-y-4">
    <div className="flex flex-wrap gap-2">{codes.map(c=><button key={c} className="country" onClick={()=>set(codes.filter(x=>x!==c))} aria-label={`Remove ${countryName(c)}`}>{countryName(c)} <X size={16}/></button>)}</div>
    {codes.length>=MAX_COUNTRIES?<p>You can include up to {MAX_COUNTRIES} countries.</p>:<>
      <label className="finder"><Search size={19}/><input aria-label="Search countries" placeholder="Search countries" value={search} onChange={e=>change(e.target.value)} /></label>
      <div className="max-h-52 overflow-y-auto pr-2" aria-label="Available countries">{options.map(c=><button className="country-row" key={c.code} onClick={()=>{set([...codes,c.code]);change('');}}>{c.name}<span aria-hidden="true">+</span></button>)}{!options.length&&<p className="text-sm text-muted-foreground">No other matching countries. Try another name.</p>}</div>
    </>}
    {!codes.length&&<p role="status">Choose at least one country to continue.</p>}
  </div>;
}

type Budget=ReturnType<typeof campaignBudget>;
export function Spending({currency,daily,monthly,update,setMonthly,plan,limitText,manual}:{currency:string;daily:string;monthly:string;update:(v:string)=>void;setMonthly:(v:string)=>void;plan:Budget;limitText:string;manual:boolean}) {
  const money=(n:number)=>moneyMinor(n,currency);
  const presets=['USD','CAD','GBP','EUR','AUD','NZD'].includes(currency)?['5','10','20','50']:[];
  return <div className="space-y-5">
    <div className="daily"><label htmlFor="average-budget">Average per day ({currency})</label>
      <input id="average-budget" inputMode="decimal" autoComplete="off" placeholder="0" value={daily} onChange={e=>update(e.target.value.trim())} aria-invalid={!!daily&&!plan.ok}/>
      {!!presets.length&&<div className="flex flex-wrap justify-center gap-2">{presets.map(n=><button key={n} className="quick" aria-pressed={Number(n)===Number(daily)} onClick={()=>update(n)}>{new Intl.NumberFormat('en-US',{style:'currency',currency,maximumFractionDigits:0}).format(Number(n))}</button>)}</div>}
    </div>
    <div aria-live="polite" className="space-y-2 text-sm">{plan.ok?<>
      {!manual&&<div className="flex justify-between gap-2"><span>{plan.sets===2?'Feed and Stories / Reels':'One ad set'}</span><strong>{money(plan.perSet)}{plan.sets>1?' each':''} per day</strong></div>}
      <div className="flex justify-between gap-2"><span>30-day estimate</span><strong>{money(plan.estimate)}</strong></div>
    </>:daily?<p role="alert">{plan.error}</p>:<p>Choose an amount to see the monthly estimate.</p>}</div>
    {!manual&&plan.ok&&<div className="space-y-2 border-t pt-4"><label className="flex items-center justify-between gap-2 font-medium">Workspace monthly limit ({currency})<input className="limit" inputMode="numeric" value={monthly} onChange={e=>setMonthly(e.target.value)} /></label>
      {!plan.limit.ok&&<p role="alert">{plan.limit.error}</p>}
      <p className="text-sm text-muted-foreground">{limitText} When reported spend hits this limit, Komendly requests a pause. Reporting can lag.</p>
      {plan.pausesEarly&&<p role="status" className="text-sm text-primary">At this pace you’d reach the monthly limit before 30 days, and your ads would pause early. Lower the daily amount or raise the limit.</p>}
    </div>}
    <details className="text-sm text-muted-foreground"><summary className="cursor-pointer font-medium text-foreground"><CircleHelp className="mr-1 inline size-4"/> Why can daily spend vary?</summary><p className="mt-2">Meta bills you separately. It may spend more on some days and less on others. The daily amount is an average, not a hard cap.</p></details>
  </div>;
}
