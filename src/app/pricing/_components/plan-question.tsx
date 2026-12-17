'use client';

import { useEffect, useRef, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

export function PlanQuestion({practice}:{practice:boolean}) {
  const [verifiedEmail,setVerifiedEmail] = useState('');
  useEffect(()=>{
    if (practice) return;
    const controller = new AbortController();
    fetch('/api/ads/inbound/site',{cache:'no-store',signal:controller.signal}).then(res=>res.ok ? res.json() : null)
      .then(data=>{ if (data?.email && !controller.signal.aborted) setVerifiedEmail(data.email); }).catch(()=>{});
    return ()=>controller.abort();
  },[practice]);
  const [pending,setPending] = useState(false);
  const [error,setError] = useState('');
  const [received,setReceived] = useState(false);
  const submission = useRef('');
  const receiptRef = useRef<HTMLDivElement>(null);
  if (!practice && !verifiedEmail) return null;
  return (
    <section onFocusCapture={event=>{event.currentTarget.dataset.engaged='true';}} id="plan-question" aria-labelledby="question-title" className="mx-auto max-w-2xl scroll-mt-24 px-4 pb-14 sm:px-6">
      <h2 id="question-title" className="font-display text-2xl font-medium">Still deciding which plan fits?</h2>
      <p className="mt-2 text-sm text-muted-foreground">{practice ? 'Practice only. Use a sample address. No email will be sent.' : 'Tell us what you want to make and how often. Leave out payment details and passwords.'}</p>
      <div role="status" ref={receiptRef} tabIndex={-1} className="scroll-mt-24 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring">
        {received && <p className="mt-5 flex items-center gap-2 font-medium"><CheckCircle2 className="size-5 shrink-0" aria-hidden />{practice ? 'Test question saved. No email sent.' : 'Question received. We’ll use your email only to answer this question.'}</p>}
      </div>
      {!received && <form className="mt-5 space-y-4" onSubmit={async event=>{
        event.preventDefault();
        if (pending) return;
        const data = new FormData(event.currentTarget);
        setPending(true); setError('');
        try {
          submission.current ||= crypto.randomUUID();
          const result = await fetch('/api/ads/inbound/site',{method:'POST',headers:{'content-type':'application/json'},
            body:JSON.stringify({id:submission.current,email:data.get('email'),question:data.get('question'),consent:data.has('consent')})});
          if (result.status===429) return setError('Too many questions. Try again in an hour.');
          if (result.status===422) return setError('Check your email and enter a question of at least 8 characters.');
          const receipt = await result.json();
          if (!result.ok || receipt.ok !== true || receipt.practice !== practice) throw new Error('Receipt unavailable');
          setReceived(true);
          requestAnimationFrame(()=>{
            receiptRef.current?.focus({preventScroll:true});
            receiptRef.current?.scrollIntoView({block:'center',behavior:'instant'});
          });
        } catch { setError('We couldn’t confirm receipt. Your question is still here. Try again.'); }
        finally { setPending(false); }
      }}>
        <label className="block text-sm font-medium">Email for your reply
          <Input name="email" type="email" readOnly={!practice} defaultValue={verifiedEmail} autoComplete={practice?'off':'email'} maxLength={254} required disabled={pending} className="mt-2 h-11 border-muted-foreground" />
        </label>
        <label className="block text-sm font-medium">Your question
          <Textarea name="question" rows={3} required minLength={8} maxLength={1200} disabled={pending} className="mt-2 min-h-24 border-muted-foreground" placeholder="I need four ads a month. Would a one-time pack work?" />
        </label>
        <label className="flex min-h-11 items-center gap-3 text-sm">
          <input type="checkbox" autoComplete="off" required name="consent" disabled={pending} className="size-5 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring" />
          Komendly can email me about this question only.
        </label>
        {error && <p role="alert" className="text-sm font-medium">{error}</p>}
        <div className="flex flex-wrap items-center gap-5">
          <Button type="submit" size="lg" disabled={pending} className="min-h-11">{pending?'Saving…':practice?'Save test question':'Send question'}</Button>
          <a href="/privacy" className="text-sm underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring">Privacy policy</a>
        </div>
      </form>}
    </section>
  );
}
