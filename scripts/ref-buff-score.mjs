#!/usr/bin/env node
// Offline only. Input is unblinded once the reviewer scores and pair manifest are locked.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';

const digest = z.string().regex(/^[0-9a-f]{64}$/);
const locked = z.object({ catalog: digest, assets: digest, brief: digest, momentSet: digest, config: digest });
const arm = z.object({ locked, render: digest.nullable(), durationMs: z.number().nonnegative(), costMicros: z.number().int().nonnegative() });
const pair = z.object({ id: z.string().min(1), family: z.string().min(1), group: z.string().min(1), reviewer: z.enum(['editor', 'assistant']), audioReviewed: z.boolean(), preference: z.enum(['timeline', 'baseline', 'tie']).nullable(), baseline: arm, timeline: arm });
const input = z.object({ planned: z.number().int().min(50).max(300), pairs: z.array(pair).max(300) });
const mean = (xs) => xs.length ? xs.reduce((a,b)=>a+b,0) / xs.length : null;
const percentile = (xs, q) => xs.length ? [...xs].sort((a,b)=>a-b)[Math.ceil(xs.length*q)-1] : null;

// Exact percentile bootstrap distribution of the brief-level mean; outcomes are 0, .5, 1.
export function scoreInterval(wins, ties, losses) {
  const count = wins + ties + losses;
  if (!count) return null;
  let pdf = [1];
  for (let i=0; i<count; i++) {
    const next = Array(pdf.length+2).fill(0);
    for (let j=0; j<pdf.length; j++) {
      next[j] += pdf[j]*losses/count; next[j+1] += pdf[j]*ties/count; next[j+2] += pdf[j]*wins/count;
    }
    pdf = next;
  }
  const quantile = (q) => { let total=0; return pdf.findIndex(p => (total += p) >= q)/(count*2); };
  return [quantile(.025),quantile(.975)];
}
export function evaluate(raw) {
  const {planned,pairs} = input.parse(raw);
  if (pairs.length > planned) throw new Error('Attempted pairs exceed the locked plan');
  if (new Set(pairs.map(p=>p.id)).size !== pairs.length || new Set(pairs.map(p=>p.family)).size !== pairs.length) throw new Error('Require distinct held-out briefs and source families');
  for(const p of pairs) {
    if(Object.keys(p.baseline.locked).some(k=>p.baseline.locked[k]!==p.timeline.locked[k])) throw new Error(`Unmatched inputs: ${p.id}`);
    if(p.preference!==null && (!p.baseline.render || !p.timeline.render)) throw new Error(`Scored a missing render: ${p.id}`);
    if (p.baseline.render && p.baseline.render === p.timeline.render && p.preference && p.preference !== 'tie') throw new Error(`Comparing identical renders: ${p.id}`);
  }
  const tally = ps=>{
    const wins=ps.filter(p=>p.preference==='timeline').length,ties=ps.filter(p=>p.preference==='tie').length,losses=ps.filter(p=>p.preference==='baseline').length;
    return {wins,ties,losses,incomplete:ps.length-wins-ties-losses,preference:mean([...Array(wins).fill(1),...Array(ties).fill(.5),...Array(losses).fill(0)]),ci95:scoreInterval(wins,ties,losses)};
  };
  const result=tally(pairs);
  const grouped=Object.fromEntries([...new Set(pairs.map(p=>p.group))].map(g=>[g,tally(pairs.filter(p=>p.group===g))]));
  const operational=Object.fromEntries(['baseline','timeline'].map(k=>{const runs=pairs.map(p=>p[k]), times=runs.filter(r=>r.render).map(r=>r.durationMs);return [k,{attempts:runs.length,completed:times.length,p50Ms:percentile(times,.5),p95Ms:percentile(times,.95),meanCostMicros:mean(runs.map(r=>r.costMicros))}];}));
  const crossedPreferenceBar=pairs.length===planned && pairs.length-result.incomplete>=50 && result.preference>=.6 && result.ci95[0]>.5;
  return {planned,attempted:pairs.length,...result,worstCasePreference:planned ? (result.wins+.5*result.ties)/planned : null,crossedPreferenceBar,reviewerTypes:[...new Set(pairs.map(p=>p.reviewer))],scoredWithAudio:pairs.filter(p=>p.preference&&p.audioReviewed).length,grouped,operational,releaseDecision:'Needs separately audited modalities, operational guardrails and catalog proof'};
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) console.log(JSON.stringify(evaluate(JSON.parse(readFileSync(process.argv[2],'utf8'))),null,2));
