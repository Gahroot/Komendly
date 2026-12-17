'use client';

import { Rehearsal } from "./rehearsal";
import { quietHoursSchema } from "@/lib/owner-growth/contracts";
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PILOT_DAILY_LIMIT, pilotApprovalText } from '@/lib/owner-growth/contracts';
import type { GrowthView } from '@/lib/owner-growth/server';

export function WebsiteReplyRule({view,patch,busy}:{view:GrowthView;patch:(input:Record<string,unknown>,message:string)=>Promise<boolean>;busy:string|null}) {
  const [cap,setCap] = useState(String(view.policy?.maxSendsPerDay ?? PILOT_DAILY_LIMIT));
  const [quiet,setQuiet] = useState(Boolean(view.policy?.quietHours));
  const [approvedText,setApprovedText] = useState('');
  const [expires] = useState(()=>new Date(Date.now()+90*86400000).toISOString().slice(0,10));
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const quietHours = quiet ? {start:'21:00',end:'08:00',timezone} : null;
  const valid = /^[1-5]$/.test(cap);
  const text = pilotApprovalText(Number(cap),expires,quietHours);
  const approved = valid && approvedText === text;
  const saved = view.policy;
  const inputStyle = 'size-5 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring';
  return (
    <>
    <section id="website-rule" className="max-w-2xl scroll-mt-24 space-y-4 rounded-2xl border border-border bg-card p-4 text-sm text-card-foreground sm:p-6" aria-labelledby="pilot-title">
      <div className="space-y-1">
        <h2 id="pilot-title" className="font-display text-2xl">Komendly website replies</h2>
        <p className="text-muted-foreground">Internal pilot only. Your trial and billing stay unchanged.</p>
      </div>
      <p role="status" className="font-medium">{saved ? (view.sendingLive ? 'First replies are on.' : 'Rule saved. Sending is off.') : 'No rule approved. Sending is off.'}</p>
      {saved ? <p className="leading-relaxed">{saved.approvalText}</p> : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label htmlFor="pilot-limit">Most replies in 24 hours (1–{PILOT_DAILY_LIMIT})</Label>
            <Input id="pilot-limit" className="h-11 w-20" type="number" min={1} max={PILOT_DAILY_LIMIT} value={cap} aria-invalid={!valid} onChange={e=>{setCap(e.target.value);setApprovedText('');}} />
          </div>
          <label className="flex min-h-11 items-center gap-3">
            <input className={inputStyle} type="checkbox" checked={quiet} onChange={e=>{setQuiet(e.target.checked);setApprovedText('');}} />
            Keep 9 pm to 8 am quiet ({timezone})
          </label>
          <p className="border-l-2 border-primary pl-4 leading-relaxed">{valid ? text : 'Choose a whole number from 1 to 5.'}</p>
          <label className="flex min-h-11 items-center gap-3 font-medium">
            <input type="checkbox" className={inputStyle} disabled={!valid} checked={approved} onChange={e=>setApprovedText(e.target.checked ? text : '')} />
            I approve this website-only rule
          </label>
        </>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {saved ? <Button className="min-h-11" variant="outline" disabled={busy!==null} onClick={()=>patch({action:'policy',autoSend:false,agreed:true},'Website rule revoked.')}>Revoke website rule</Button> :
          <Button className="min-h-11" disabled={!approved || busy!==null} onClick={async()=>{
            if(await patch({action:'policy',autoSend:true,agreed:true,approvalText:text,maxSendsPerDay:Number(cap),quietHours,expiresInDays:90},'Website rule approved.')) setApprovedText('');
          }}>Approve website rule</Button>}
        {view.paused && <span className="text-muted-foreground">Ozzy stays paused until you resume.</span>}
      </div>
    </section>
    <div className="max-w-2xl">
      {saved || valid ? (
        <Rehearsal history={view.pilotHistory ?? []} brief={view.brief}
          cap={saved?.maxSendsPerDay ?? Number(cap)}
          quietHours={saved ? quietHoursSchema.safeParse(saved.quietHours).data ?? null : quietHours} />
      ) : <p role="status">Enter a limit from 1 to {PILOT_DAILY_LIMIT} to rehearse this rule.</p>}
    </div>
    </>
  );
}
