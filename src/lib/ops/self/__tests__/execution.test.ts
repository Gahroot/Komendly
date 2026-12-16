import { expect, it } from 'vitest';
import { completedWork } from '../execution';
const event = (name: string, props: object, day = 12) => ({ name, props, createdAt: new Date(`2026-12-${day}T09:00Z`) });
const dispatch = { type: 'start_experiment', key: 'obj:start_experiment:offer', status: 'executed' };
const optimizer = { type: 'retire_arm', params: { armId: 'abc' }, week: '2026-W49', dryRun: false, ok: true, result: 'retire cold-email arm' };
it('does not give operating credit to preparations, failed actions, tests or incomplete evidence', () => {
  expect(completedWork([
    event('growth_action', { kind:'experiment_proposal', executed:false }),
    ...[{status:'queued'}, {type:'checkpoint'}, {status:'failed'}, {test:true}, {key:''}, {type:'set_flag', key:'obj:set_flag:flag=true', previous:true}].map(x=>event('exec_dispatch',{...dispatch,...x})),
    ...[{type:'owner_decision'},{rejected:true},{ok:false},{dryRun:true},{dryRun:undefined},{params:{}},{result:'DRY RUN: would change'}].map(x=>event('optimizer_action',{...optimizer,...x}))
  ]).size).toBe(0);
});
it('credits the first completed receipt once, even if mirrored and replayed on a later day', () => {
  expect([...completedWork([event('exec_dispatch',dispatch,13),event('exec_dispatch',dispatch),event('growth_action',{executed:true,sourceId:dispatch.key}),event('optimizer_action',optimizer),event('optimizer_action',optimizer,14)])]).toEqual([['2026-12-12',2]]);
});
