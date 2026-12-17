'use client';

import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PLANS_FOR_SALE } from '@/lib/ads/billing-config';
import { STUDIO_PRICE } from '@/lib/studio/contracts';
import {
  MONTHLY_ITEMS, comparePlans, creditEstimate, credits, readCount, type MonthlyCounts,
} from '@/lib/owner-growth/plan-tools';

type PlanToolsProps = { balance: number | null; onContext: (summary: string) => void };
const focus = 'scroll-mt-24 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';
const disclosure = `min-h-11 cursor-pointer py-3 font-medium hover:text-primary ${focus}`;

function UseWithQuestion({ summary, onContext }: { summary: string; onContext: PlanToolsProps['onContext'] }) {
  return (
    <Button type="button" variant="outline" className={`h-auto min-h-11 whitespace-normal border-muted-foreground text-foreground motion-reduce:transition-none ${focus}`}
      onClick={() => onContext(summary)}>Use with question</Button>
  );
}

function CreditTool({ balance, onContext }: PlanToolsProps) {
  const id = useId();
  const [counts, setCounts] = useState<MonthlyCounts>({ statics: '', animated: '', short: '', long: '' });
  const estimate = creditEstimate(counts, balance);
  return (
    <details className="py-1">
      <summary className={disclosure}>Will my credits cover this?</summary>
      <div className="space-y-3 pb-4 tabular-nums">
        <fieldset className="min-w-0 space-y-2">
          <legend className="font-medium">What do you make each month?</legend>
          <p className="text-muted-foreground">Count each static size separately. Leave out free work and included weekly ads and videos.</p>
          {MONTHLY_ITEMS.map(({ key, label, rate }) => {
            const count = readCount(counts[key]);
            const field = `${id}-${key}`;
            return (
              <div key={key} className="flex flex-wrap items-center gap-x-2">
                <label htmlFor={field} className="min-w-24 flex-1">{label}</label>
                <Input id={field} type="text" inputMode="numeric" autoComplete="off" placeholder="0" value={counts[key]}
                  aria-invalid={count === null} aria-describedby={count === null ? `${field}-error` : undefined}
                  className={`h-11 w-[4.5rem] border-muted-foreground text-right motion-reduce:transition-none ${focus}`}
                  onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }}
                  onChange={event => setCounts({ ...counts, [key]: event.target.value })} />
                <span className="min-w-20 text-right">× {rate} = {count === null ? '—' : count * rate}</span>
                {count === null && <p id={`${field}-error`} role="alert" className="mt-1 w-full">{label}: enter a whole number from 0 to 9999.</p>}
              </div>
            );
          })}
        </fieldset>
        <p className="text-muted-foreground">Each new Studio video includes {STUDIO_PRICE.includedRevisions} revisions. Later revisions use {credits(STUDIO_PRICE.revision)} each, not counted here.</p>
        <div role="status" aria-atomic="true" className="space-y-1 border-t border-border pt-3">
          {estimate && <>
            <p className="font-semibold">{estimate.subtotals.join(' + ')} = {credits(estimate.monthly)} per month</p>
            {estimate.monthly === 0 ? <p>Enter a quantity to check coverage.</p>
              : estimate.difference === null ? <p>Current balance unavailable. Compare the total with your available credits.</p>
              : <p>{estimate.difference < 0 ? `No. You’re ${credits(-estimate.difference)} short.` : `Yes. You’d have ${credits(estimate.difference)} left.`} Balance: {estimate.available}.</p>}
          </>}
        </div>
        {estimate && estimate.monthly > 0 && <>
          <div className="space-y-1">
            <p className="font-medium">How long each pack lasts on its own</p>
            {estimate.packs.map(pack => (
              <p key={pack.credits}>
                {pack.months === 0
                  ? `${pack.credits} of ${estimate.monthly} credits: ${credits(estimate.monthly - pack.credits)} short of one month.`
                  : `${pack.credits} ÷ ${estimate.monthly} = ${pack.months} full ${pack.months === 1 ? 'month' : 'months'}, ${credits(pack.left)} left.`}
              </p>
            ))}
          </div>
          <p className="text-muted-foreground">Pack credits never expire and don’t unlock subscription features. Unused plan credits expire at renewal.</p>
          <UseWithQuestion summary={estimate.summary} onContext={onContext} />
        </>}
      </div>
    </details>
  );
}

function FeatureTool({ onContext }: Pick<PlanToolsProps, 'onContext'>) {
  const [first, setFirst] = useState<string>(PLANS_FOR_SALE[0].key);
  const [second, setSecond] = useState('');
  const comparison = comparePlans(second ? [first, second] : [first]);
  const select = `mt-1 min-h-11 w-full min-w-0 rounded-lg border border-muted-foreground bg-background px-2 text-base text-foreground sm:text-sm ${focus}`;
  return (
    <details className="py-1">
      <summary className={disclosure}>Compare plan features</summary>
      <div className="space-y-3 pb-4">
        <p className="text-muted-foreground">Choose one plan to see its features or two to see only the differences.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="min-w-0 font-medium">Plan
            <select className={select} value={first} onChange={event => {
              if (event.target.value === second) setSecond('');
              setFirst(event.target.value);
            }}>
              {PLANS_FOR_SALE.map(plan => <option key={plan.key} value={plan.key}>{plan.name}</option>)}
            </select>
          </label>
          <label className="min-w-0 font-medium">Compare with (optional)
            <select className={select} value={second} onChange={event => setSecond(event.target.value)}>
              <option value="">No second plan</option>
              {PLANS_FOR_SALE.filter(plan => plan.key !== first).map(plan => <option key={plan.key} value={plan.key}>{plan.name}</option>)}
            </select>
          </label>
        </div>
        {comparison && <>
          <p className="sr-only" role="status">Showing {second ? 'differences between' : 'features of'} {comparison.names.join(' and ')}.</p>
          <table className="w-full table-fixed text-left [overflow-wrap:anywhere]">
            <caption className="sr-only">{second ? 'Feature differences' : 'Plan features'}</caption>
            <thead><tr>
              <th scope="col" className="py-2 font-medium">Feature</th>
              {comparison.names.map(name => <th key={name} scope="col" className="py-2 pl-2 font-medium">{name}</th>)}
            </tr></thead>
            <tbody>{comparison.rows.map(({ label, values }) => (
              <tr key={label} className="border-t border-border align-top">
                <th scope="row" className="py-2 font-normal text-muted-foreground">{label}</th>
                {values.map((value, index) => <td key={comparison.names[index]} className="py-2 pl-2">{value}</td>)}
              </tr>
            ))}</tbody>
          </table>
          {comparison.managed && <p className="text-muted-foreground">Growth Autopilot includes daily checks, lead emails and a weekly report. You pay Meta directly for ad spend.</p>}
          {comparison.agency && <p className="text-muted-foreground">Agency covers client brands. You still run their ads.</p>}
          <UseWithQuestion summary={comparison.summary} onContext={onContext} />
        </>}
      </div>
    </details>
  );
}

export function PlanTools({ balance, onContext }: PlanToolsProps) {
  return (
    <div className="divide-y divide-border rounded-2xl border border-border bg-card px-3 text-sm text-card-foreground sm:px-4">
      <CreditTool balance={balance} onContext={onContext} />
      <FeatureTool onContext={onContext} />
    </div>
  );
}
