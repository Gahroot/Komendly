'use client';

import { useEffect, useRef, useState } from 'react';
import { QuestionDemo } from './question-demo';
import { QuestionVoice } from './question-voice';
import { QuestionFeedback,type PastQuestion } from './question-feedback';
import { PlanTools } from '@/components/ads/growth/plan-tools';
import { CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

export function PlanQuestion({practice}:{practice:boolean}) {
  const [verifiedEmail,setVerifiedEmail] = useState('');
  const [question,setQuestion]=useState('');
  const [language,setLanguage]=useState('en');
  const [past,setPast]=useState<PastQuestion[]>([]);
  const [account,setAccount]=useState<{balance:number;balanceFor:string}|null>(null);
  const questionRef=useRef<HTMLTextAreaElement>(null);
  function append(text:string){
    setQuestion(old=>[old.trim(),text.trim()].filter(Boolean).join('\n'));
    questionRef.current?.focus();
  }
  useEffect(()=>{
    const controller = new AbortController();
    fetch('/api/ads/inbound/site',{cache:'no-store',signal:controller.signal}).then(res=>res.ok ? res.json() : null)
      .then(data=>{ if(!data||controller.signal.aborted)return;
        if (data.email) setVerifiedEmail(data.email);
        if (Array.isArray(data.questions)) setPast(data.questions);
        if (Number.isInteger(data.balance)) setAccount({balance:data.balance,balanceFor:data.balanceFor}); }).catch(()=>{});
    return ()=>controller.abort();
  },[practice]);
  const [pending,setPending] = useState(false);
  const [error,setError] = useState('');
  const [received,setReceived] = useState(false);
  const submission = useRef('');
  const receiptRef = useRef<HTMLDivElement>(null);
  const feedback=past.length ? <QuestionFeedback items={past}/> : null;
  if (!practice && !verifiedEmail) return feedback;
  return (<>
    {feedback}
    <section onFocusCapture={event=>{event.currentTarget.dataset.engaged='true';}} id="plan-question" aria-labelledby="question-title" className="mx-auto max-w-2xl scroll-mt-24 px-4 pb-14 sm:px-6">
      <h2 id="question-title" className="font-display text-2xl font-medium">Still deciding which plan fits?</h2>
      <p className="mt-2 text-sm text-muted-foreground">{practice ? 'Practice only. Use a sample address. No email will be sent.' : 'Tell us what you want to make and how often. Leave out payment details and passwords.'}</p>
      <div role="status" ref={receiptRef} tabIndex={-1} className="scroll-mt-24 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring">
        {received && <p className="mt-5 flex items-center gap-2 font-medium"><CheckCircle2 className="size-5 shrink-0" aria-hidden />{practice ? 'Test question saved. No email sent.' : 'Question received. We’ll use your email only to answer this question.'}</p>}
      </div>
      {received && <QuestionDemo question={question}/>}
      {!received && <div className="mt-4 space-y-2">
        {account && <p className="break-words text-sm text-muted-foreground">Credit balance for {account.balanceFor}. Your balance stays private.</p>}
        <PlanTools balance={account?.balance??null} onContext={append}/>
      </div>}
      {!received && <form className="mt-5 space-y-4" onSubmit={async event=>{
        event.preventDefault();
        if (pending) return;
        const data = new FormData(event.currentTarget);
        setPending(true); setError('');
        try {
          submission.current ||= crypto.randomUUID();
          const result = await fetch('/api/ads/inbound/site',{method:'POST',headers:{'content-type':'application/json'},
            body:JSON.stringify({id:submission.current,email:data.get('email'),question:data.get('question'),language,consent:data.has('consent')})});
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
        <QuestionVoice language={language} onLanguage={setLanguage} onTranscript={append} disabled={pending}/>
        <label className="block text-sm font-medium">Your question
          <Textarea ref={questionRef} value={question} onChange={e=>setQuestion(e.target.value)} name="question" rows={3} required minLength={8} maxLength={1200} disabled={pending} className="mt-2 min-h-24 border-muted-foreground" placeholder="I need four ads a month. Would a one-time pack work?" />
        </label>
        {question.length>1200 && <p role="alert">Shorten your question by {question.length-1200} characters before sending.</p>}
        <label className="flex min-h-11 items-center gap-3 text-sm">
          <input type="checkbox" autoComplete="off" required name="consent" disabled={pending} className="size-5 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring" />
          Komendly can email me about this question only.
        </label>
        {error && <p role="alert" className="text-sm font-medium">{error}</p>}
        <div className="flex flex-wrap items-center gap-5">
          <Button type="submit" size="lg" disabled={pending||question.length>1200} className="min-h-11">{pending?'Saving…':practice?'Save test question':'Send question'}</Button>
          <a href="/privacy" className="text-sm underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring">Privacy policy</a>
        </div>
      </form>}
    </section>
  </>);
}
