// Captain Ozzy in the Studio thread (pure, client-safe): the live fold of captain_step / captain_blocks StudioEvents
// and the finished answer read from StudioMessage.attachments. Video turns never carry either, so they are untouched.
import { captainAttachment, captainBlockSchema, captainStepSchema, type CaptainBlock, type CaptainStep } from "@/lib/captain/contracts";

export interface ThreadCaptain {
  steps: CaptainStep[];
  blocks: CaptainBlock[];
  suggestions: string[];
  /** Came from the finished message's attachment: replayed or late events no longer change it. */
  final: boolean;
}

/** The finished answer's Captain parts, or null for any other message (video turns, user messages). */
export function captainFromAttachments(attachments: unknown): ThreadCaptain | null {
  const c = captainAttachment(attachments);
  return c ? { steps: c.steps, blocks: c.blocks, suggestions: c.suggestions, final: true } : null;
}

function sameStep(a: CaptainStep, b: CaptainStep): boolean {
  return a.label === b.label && a.status === b.status && a.tool === b.tool && a.detail === b.detail;
}

/** Upsert by id, keeping first-seen order. Returns the same array when nothing changed (replays). */
export function upsertCaptainStep(steps: readonly CaptainStep[], step: CaptainStep): CaptainStep[] {
  const i = steps.findIndex((s) => s.id === step.id);
  if (i === -1) return [...steps, step];
  if (sameStep(steps[i]!, step)) return steps as CaptainStep[];
  const out = steps.slice();
  out[i] = step;
  return out;
}

/** Blocks replace by id (a work block going queued -> ready) and append in arrival order. */
export function mergeCaptainBlocks(blocks: readonly CaptainBlock[], incoming: readonly CaptainBlock[]): CaptainBlock[] {
  if (incoming.length === 0) return blocks as CaptainBlock[];
  const out = blocks.slice();
  for (const b of incoming) {
    const i = out.findIndex((x) => x.id === b.id);
    if (i === -1) out.push(b);
    else out[i] = b;
  }
  return out;
}

/** Apply one captain_* event. null = not a Captain event, malformed, or the answer is already final. */
export function applyCaptainEvent(current: ThreadCaptain | null | undefined, type: string, data: Record<string, unknown>): ThreadCaptain | null {
  if (current?.final) return null;
  const base: ThreadCaptain = current ?? { steps: [], blocks: [], suggestions: [], final: false };
  if (type === "captain_step") {
    const p = captainStepSchema.safeParse(data);
    if (!p.success) return null;
    const steps = upsertCaptainStep(base.steps, p.data);
    return steps === base.steps && current ? null : { ...base, steps };
  }
  if (type === "captain_blocks") {
    const raw = Array.isArray(data.blocks) ? data.blocks : [];
    const valid: CaptainBlock[] = [];
    for (const b of raw) {
      const p = captainBlockSchema.safeParse(b);
      if (p.success) valid.push(p.data);
    }
    if (valid.length === 0) return null;
    return { ...base, blocks: mergeCaptainBlocks(base.blocks, valid) };
  }
  return null;
}

/** The step running now (newest first), for the live line and the screen-reader status. */
export function runningCaptainStep(steps: readonly CaptainStep[]): CaptainStep | null {
  for (let i = steps.length - 1; i >= 0; i--) if (steps[i]!.status === "running") return steps[i]!;
  return null;
}
