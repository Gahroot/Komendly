'use client';
import {useState} from 'react';
import {Button} from '@/components/ui/button';

const choices = {answered:'Answered',unclear:'Still unclear',price:'Price is the blocker',missing:'Missing a feature'};
export type PastQuestion={attemptId:string;message:string;rating:keyof typeof choices|null};
export function QuestionFeedback({items}:{items:PastQuestion[]}) {
  return <section className="mx-auto max-w-2xl space-y-4 px-4 pb-16 sm:px-6" aria-labelledby="past-questions">
    <h2 id="past-questions" className="font-display text-2xl">Did Ozzy’s reply help?</h2>
    {items.map(item=><Feedback key={item.attemptId} item={item}/>)}
  </section>;
}
function Feedback({item}:{item:PastQuestion}){
  const [rating,setRating]=useState(item.rating);
  const [busy,setBusy]=useState(false);
  const [status,setStatus]=useState('');
  return <fieldset className="min-w-0 space-y-3" disabled={busy}>
    <legend className="break-words text-sm">{item.message}</legend>
    <div className="flex flex-wrap gap-2">{(Object.keys(choices) as (keyof typeof choices)[]).map(key=><Button key={key} type="button" variant={rating===key?'default':'outline'} aria-pressed={rating===key} className="min-h-11" onClick={async()=>{
      setBusy(true);setStatus('Saving…');
      try {
        const r=await fetch('/api/ads/inbound/site',{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({attemptId:item.attemptId,rating:key})});
        if(!r.ok||(await r.json()).rating!==key)throw Error();
        setRating(key);setStatus('Thanks. Your feedback is saved.');
      }catch{setStatus('Could not save. Refresh and try again.')}finally{setBusy(false)}
    }}>{choices[key]}</Button>)}</div>
    <p role="status" className="text-sm text-muted-foreground">{status||'Optional. Your choice won’t trigger another email.'}</p>
  </fieldset>;
}
