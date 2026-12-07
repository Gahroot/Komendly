// Exec build_request -> ops-coder code_fix bridge (pure TS; engine COPYs src/lib/exec/). The executive layer still never
// writes code: with AdsFeatureFlag sys_build_to_coder ON (default OFF; in EMERGENCY_FLAGS) an approved, pending build
// request is filed as an ops-coder task, which keeps every ops-coder guard (diff size, protected paths, tests, DRY mode).
// The coder's terminal update is copied back onto the build request so the objective's checkpoint can measure the outcome.
export const BUILD_TO_CODER_FLAG = "sys_build_to_coder";
export const MAX_BUILDS_TO_CODER_PER_DAY = 2;

export interface BuildRequestRow { id: string; props: { title?: string; kind?: string; spec?: string; acceptance?: string[]; objectiveId?: string; status?: string; coderKey?: string } }
export interface CoderUpdateRow { key: string; status: string; note?: string; commit?: string }

export const coderKeyFor = (buildId: string) => `build:${buildId}`;

/** The ops-coder task for a pending build request, or null when it isn't eligible (already routed, incomplete, not pending). */
export function coderTaskFor(b: BuildRequestRow): Record<string, unknown> | null {
  const p = b.props;
  if ((p.status ?? "pending") !== "pending" || p.coderKey || !p.title || !p.spec || !p.acceptance?.length) return null;
  const detail = [
    `Executive build request ${b.id}${p.objectiveId ? ` for objective ${p.objectiveId}` : ""} (kind: ${p.kind ?? "unknown"}).`,
    "", p.spec, "", "Acceptance (each must be covered by a test that fails without the change):", ...p.acceptance.map((a) => `- ${a}`),
  ].join("\n").slice(0, 6000);
  return { kind: "code_fix", key: coderKeyFor(b.id), title: p.title.slice(0, 200), detail, area: "unknown", severity: "p3", createdBy: "exec" };
}

const TERMINAL: Record<string, "done" | "blocked"> = { shipped: "done", rolled_back: "blocked", failed: "blocked", needs_human: "blocked" };
/** New props for the build request once the coder finished (null = nothing to copy yet). A DRY RUN ship is not "done". */
export function buildStatusFromCoder(b: BuildRequestRow, updates: readonly CoderUpdateRow[], now: Date): Record<string, unknown> | null {
  if (!b.props.coderKey || b.props.status === "done" || b.props.status === "blocked") return null;
  const last = [...updates].filter((u) => u.key === b.props.coderKey && TERMINAL[u.status]).pop();
  if (!last) return null;
  const dry = (last.note ?? "").startsWith("[DRY RUN");
  const status = dry ? "blocked" : TERMINAL[last.status]!;
  return { ...b.props, status, coderStatus: last.status, coderNote: (last.note ?? "").slice(0, 1000), ...(last.commit ? { commit: last.commit } : {}),
    [status === "done" ? "doneAt" : "blockedAt"]: now.toISOString(), ...(dry ? { blockedReason: "ops-coder is in dry mode: the patch is in coderNote for a human to apply" } : {}) };
}
