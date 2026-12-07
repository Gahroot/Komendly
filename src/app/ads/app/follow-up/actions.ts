"use server";

import { previewCommandSchema, type PreviewTransition } from "@/lib/follow-up/preview";
import { revalidatePath } from "next/cache";
import { changeLive, liveAvailable, retryAction } from "@/lib/follow-up/live-server";
import { loadPreview, loadPreviewProgress, previewOwner, savePreview } from "@/lib/follow-up/preview-server";

export async function updatePreview(_prior: PreviewTransition, form: FormData): Promise<PreviewTransition> {
  const owner = await previewOwner();
  if (!owner) return { state: { revision: 0, rule: null, history: [] }, error: "Sign in as this workspace’s owner to use the preview." };
  const command = previewCommandSchema.safeParse(Object.fromEntries(form));
  if (!command.success) {
    const { state } = await loadPreview(owner.workspace.id);
    return { state, error: command.error.issues[0]?.message ?? "Check your test rule and try again." };
  }
  try {
    return await savePreview(owner, command.data);
  } catch (error) {
    console.error("[follow-up preview] save failed", error instanceof Error ? error.name : "unknown");
    const { state } = await loadPreview(owner.workspace.id);
    return { state, error: "Couldn’t save this change. Try again." };
  }
}

export async function readPreviewProgress(): Promise<PreviewTransition | null> {
  const owner = await previewOwner();
  if (!owner) return null;
  return loadPreviewProgress(owner.workspace.id);
}

export async function updateLive(_prior: { ok: boolean; message: string } | null, form: FormData): Promise<{ ok: boolean; message: string }> {
  const owner = await previewOwner();
  if (!owner || !liveAvailable()) return { ok: false, message: "Sign in as this workspace's owner." };
  const action = form.get("action");
  if (action === "retry") {
    const id = form.get("id");
    if (typeof id !== "string" || !id.startsWith("fu-act:")) return { ok: false, message: "Unknown follow-up." };
    const result = await retryAction(owner, id);
    revalidatePath("/ads/app/follow-up");
    return result;
  }
  if (action !== "activate" && action !== "pause" && action !== "resume") return { ok: false, message: "Unknown action." };
  try {
    const result = await changeLive(owner, { action });
    revalidatePath("/ads/app/follow-up");
    return result;
  } catch (error) {
    console.error("[follow-up live] change failed", error instanceof Error ? error.name : "unknown");
    return { ok: false, message: "Couldn't save that. Try again." };
  }
}
