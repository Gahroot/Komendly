// Final-render retries for a Studio turn. Under load the box runs out of threads (pthread_create EAGAIN) and
// HyperFrames then reports it as "headless dependencies" missing; that clears once other renders finish, so
// those failures get a longer backoff than an ordinary hiccup.

import { sleep as abortableSleep } from "../util/sleep";

export interface RenderTry { code: number; stdout: string; stderr: string }

/** Pure: the render failed because the machine was out of capacity (not a broken composition). */
export function isRenderOverload(r: RenderTry): boolean {
  const out = `${r.stderr}\n${r.stdout}`;
  // Failed with no output at all: the renderer never started (spawn EAGAIN / killed for lack of tasks), not a composition bug.
  if (r.code !== 0 && !out.trim()) return true;
  return /Resource temporarily unavailable|pthread_create|EAGAIN|ENOMEM|EMFILE|Cannot allocate memory|Chrome could not (start|launch)|Failed to launch the browser|headless dependencies|hyperframes doctor|Failed to start BrowserThread|Target closed|browser has disconnected/i.test(out);
}

/** Waits before each retry: [ms, single Chrome worker?]. Overload waits up to ~3.5 min in total. */
export function renderRetryPlan(overload: boolean): Array<{ waitMs: number; workers1: boolean }> {
  return overload
    ? [{ waitMs: 15_000, workers1: false }, { waitMs: 45_000, workers1: true }, { waitMs: 90_000, workers1: true }, { waitMs: 60_000, workers1: true }]
    : [{ waitMs: 3_000, workers1: false }, { waitMs: 20_000, workers1: true }];
}

export async function renderWithRetries<R extends RenderTry>(
  render: (o: { attempt: number; workers1: boolean }) => Promise<R>,
  o: { signal: AbortSignal; sleep?: (ms: number) => Promise<void>; onRetry?: (attempt: number, r: R) => void; waitForRoom?: () => Promise<void> },
): Promise<R> {
  const sleep = o.sleep ?? ((ms: number) => abortableSleep(ms, o.signal).catch(() => undefined));
  // Before every attempt: wait until the box has task room (several turns rendering at once ran it out: prod 4 Dec, spawn EAGAIN).
  const room = async () => { if (o.waitForRoom) await o.waitForRoom().catch(() => undefined); };
  await room();
  let rr = await render({ attempt: 0, workers1: false });
  if (rr.code === 0 || o.signal.aborted) return rr;
  let overload = isRenderOverload(rr);
  let plan = renderRetryPlan(overload);
  for (let i = 0; i < plan.length; i++) {
    if (rr.code === 0 || o.signal.aborted) break;
    o.onRetry?.(i + 1, rr);
    await sleep(plan[i]!.waitMs);
    if (o.signal.aborted) break;
    await room();
    rr = await render({ attempt: i + 1, workers1: plan[i]!.workers1 });
    // A later try that hits the capacity wall switches to the long overload plan (an ordinary hiccup plan gives up in ~25 s).
    if (rr.code !== 0 && !overload && isRenderOverload(rr)) { overload = true; plan = [...plan.slice(0, i + 1), ...renderRetryPlan(true)]; }
  }
  return rr;
}
