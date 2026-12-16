// Count receipts, not the growth_action journal (which mirrors dispatches and also records proposals).
type Receipt = { name: string; props: unknown; createdAt: Date };
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' ? value as Record<string, unknown> : {};
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';

export function completedWork(rows: readonly Receipt[]) {
  const byDay = new Map<string, number>();
  const seen = new Set<string>();
  for (const row of [...rows].sort((a,b) => +a.createdAt - +b.createdAt)) {
    const p = record(row.props);
    if (p.dryRun || p.test || p.simulated || p.rejected || p.ok === false) continue;
    let id = '';
    if (row.name === 'exec_dispatch' && p.status === 'executed' && text(p.key)) {
      // These receipts are emitted only AFTER the experiment write succeeds.
      if (p.type === 'start_experiment' || p.type === 'stop_experiment') id = `dispatch:${text(p.key)}`;
      if (p.type === 'set_flag' && typeof p.previous === 'boolean' && text(p.key).endsWith(`=${!p.previous}`)) id = `dispatch:${text(p.key)}`;
    }
    if (row.name === 'optimizer_action' && p.ok === true && p.dryRun === false && text(p.week) && text(p.result) && !/^dry run/i.test(text(p.result))) {
      const params = record(p.params);
      const key = p.type === 'retire_arm' ? params.armId : p.type === 'suspend_system' ? params.flag :
        p.type === 'start_experiment' || p.type === 'conclude_experiment' ? params.key : null;
      if (text(key)) id = `optimizer:${p.week}:${p.type}:${text(key)}`;
    }
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const day = row.createdAt.toISOString().slice(0,10);
    byDay.set(day, (byDay.get(day) ?? 0) + 1);
  }
  return byDay;
}
