// Captain "edit_ad": change a still ad Komendly made, from chat. Same jobs as the Edit panel (edit_static, and convert_flat first when
// the words are baked into the picture): free, undoable, no card. It never changes a copy already published to Meta or Google.
import { AdEditPatchSchema, describePatch, editModeOf, type AdEditPatch } from "../../../src/lib/ads/edit-contract";
import { decideEditAccess } from "../../../src/lib/ads/edit-access-rule";
import { MAKE_EDITABLE_FLAG, isFlatAd } from "../../../src/lib/ads/convert-contract";
import { APP_PAGES, CAPTAIN_AD_EDIT_EVENT, appPageHref, captainAdEditSchema, type CaptainAdEdit, type CaptainBlock, type CaptainToolArgs } from "../../../src/lib/captain/contracts";
import type { AdEditProgress, CaptainStore } from "./store";
import { adItem, blockList, jsonEqual, recordFollowup, requireActions, ToolRefusal, type ToolEnv, type ToolOutput } from "./tools";

/** A plain text/colour edit renders in seconds, so the turn waits this long to show it in the same reply. */
export const EDIT_WAIT_MS = 45_000;
const POLL_MS = 1_500;
const LIVE_COPY = "Copies already published to Meta or Google are not changed; the edited version has to be published again.";

function patchOf(a: CaptainToolArgs<"edit_ad">): AdEditPatch | null {
  const { adId: _ad, undo, removePhoto, ...rest } = a;
  const raw = Object.fromEntries(Object.entries({ ...rest, ...(removePhoto ? { imageKey: null } : {}) }).filter(([, v]) => v !== undefined));
  if (undo) {
    if (Object.keys(raw).length) throw new ToolRefusal("Undo goes alone: undo first, then make the new change.");
    return null;
  }
  for (const k of ["body", "cta"] as const) if (raw[k] === "") raw[k] = null;
  const p = AdEditPatchSchema.safeParse(raw);
  if (!p.success) throw new ToolRefusal("Say what to change on the ad: headline, text, button, layout, colour, background, logo or photo off.");
  return p.data;
}

/** Follow one edit: once a flat picture is converted, its text edit is queued here (locked, once). */
export async function advanceAdEdit(store: CaptainStore, workspaceId: string, e: CaptainAdEdit): Promise<AdEditProgress> {
  if (e.convertId) {
    const c = await store.convertState(workspaceId, e.adId, e.convertId);
    if (c.state !== "done") return c;
  }
  const s = await store.editState(workspaceId, e.adId, e.editId);
  if (s) return s;
  const q = await store.queueEdit(workspaceId, e);
  return q.ok ? { state: "working" } : q.busy ? { state: "working" } : { state: "failed", error: q.reason };
}

const wait = (ms: number, signal?: AbortSignal) => new Promise<void>((res) => {
  if (signal?.aborted) { res(); return; }
  const onAbort = () => { clearTimeout(t); res(); };
  const t = setTimeout(() => {
    signal?.removeEventListener("abort", onAbort);
    res();
  }, ms);
  signal?.addEventListener("abort", onAbort, { once: true });
});

export async function editAdTool(env: ToolEnv, args: CaptainToolArgs<"edit_ad">, o: { waitMs?: number; pollMs?: number } = {}): Promise<ToolOutput> {
  await requireActions(env);
  const { store, ws } = env;
  const patch = patchOf(args);
  const ad = await store.editableAd(ws.id, args.adId);
  if (!ad) throw new ToolRefusal(`Ad ${args.adId} isn't a Komendly ad in this workspace. Use an ad id from my_creative (an ad that only exists on Meta can't be edited here).`);
  const pass = await store.editPass(ws.id, env.now);
  if (!decideEditAccess({ workspace: ws, passBoughtAt: pass.boughtAt, passRefundedAt: pass.refundedAt, now: env.now }).allowed) {
    const blocks: CaptainBlock[] = [{ kind: "notice", id: env.nextBlockId(), tone: "blocked", text: "Editing ads comes with a paid plan or the one-time editor pass. Nothing was changed.", action: { label: APP_PAGES.pricing.label, href: APP_PAGES.pricing.href } }];
    return { text: "NOT changed: editing needs a paid plan or the editor pass." + blockList(blocks), blocks };
  }
  if (ad.status !== "ready") throw new ToolRefusal("That ad isn't finished yet. Try again when it's ready. Nothing was changed.");
  const mode = editModeOf(ad);
  if (mode === "none") throw new ToolRefusal("Only still ads can be edited. For a video, describe the change and use make_video. Nothing was changed.");
  if (!patch && !ad.hasEdits) throw new ToolRefusal("That ad hasn't been edited, so there is nothing to undo.");
  const needsConvert = !!patch && mode === "redo";
  if (needsConvert && (!isFlatAd(ad) || (await store.flag(MAKE_EDITABLE_FLAG)) !== true)) {
    throw new ToolRefusal("The words on that ad are part of the picture, so it can't be edited. Offer a fresh version with propose_ads_pack (fromAdId). Nothing was changed.");
  }
  const what = patch ? describePatch(patch) : "Undo the last change.";

  // A restarted turn asks for the same change again: follow the first one instead of editing twice.
  let prior: { id: string; edit: CaptainAdEdit } | undefined;
  for (const r of await store.events(ws.id, [CAPTAIN_AD_EDIT_EVENT], { since: new Date(env.now.getTime() - 86_400_000), take: 50 })) {
    const p = captainAdEditSchema.safeParse(r.props);
    if (p.success && (r.props as { byMessageId?: unknown }).byMessageId === env.assistantMessageId && p.data.adId === ad.id && jsonEqual(p.data.patch, patch)) {
      prior = { id: r.id, edit: p.data };
      break;
    }
  }
  let eventId = prior?.id;
  let edit: CaptainAdEdit;
  if (prior) edit = prior.edit;
  else {
    edit = { adId: ad.id, runId: ad.runId, editId: store.newId(), convertId: needsConvert ? store.newId() : null, patch, requestedBy: env.userId, sessionId: env.session.id };
    const q = needsConvert ? await store.queueConvert(ws.id, edit) : await store.queueEdit(ws.id, edit);
    if (!q.ok) throw new ToolRefusal(`${q.reason} Nothing was changed.`);
    eventId = await store.addEvent({ workspaceId: ws.id, userId: env.userId, name: CAPTAIN_AD_EDIT_EVENT, props: { ...edit, byMessageId: env.assistantMessageId } });
  }

  if (!edit.convertId) {
    const until = Date.now() + (o.waitMs ?? EDIT_WAIT_MS);
    for (;;) {
      const s = await advanceAdEdit(store, ws.id, edit);
      if (s.state === "failed") throw new ToolRefusal(`${s.error ?? "That change didn't work."} The ad is as it was.`);
      if (s.state === "done") {
        const now = await store.adById(ws.id, ad.id);
        const blocks: CaptainBlock[] = now ? [{ kind: "ads", id: env.nextBlockId(), title: patch ? "Your edited ad" : "Your ad, put back", source: "komendly", items: [adItem(now, "new")], note: "You can undo this: just ask." }] : [];
        return { text: `Done (free): ${what} The new version is saved in every size the ad has. ${LIVE_COPY}` + blockList(blocks), blocks };
      }
      if (env.signal?.aborted || Date.now() >= until) break;
      await wait(o.pollMs ?? POLL_MS, env.signal);
    }
  }
  await recordFollowup(env, "ad_edit", eventId!);
  const blocks: CaptainBlock[] = [{ kind: "notice", id: env.nextBlockId(), tone: "info", text: `${needsConvert ? "Turning the words on this ad into editable text, then changing it. This takes a few minutes." : "Your change is being made."} I'll post the new version here.`, action: { label: APP_PAGES.edit_ad.label, href: appPageHref("edit_ad", { runId: ad.runId, adId: ad.id })! } }];
  return { text: `Started, NOT done yet (free): ${what} ${needsConvert ? "The words are baked into the picture, so it is made editable first (a few minutes; it can fail, then the ad stays as it was)." : ""} It is posted in this chat when finished. ${LIVE_COPY}` + blockList(blocks), blocks };
}
