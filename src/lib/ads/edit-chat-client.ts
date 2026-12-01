// Browser-side call of the chat box (no server imports): one sentence in, a proposal or a plain message out.
import { AdEditPatchSchema, describePatch, type AdEditPatch } from "./edit-contract";
import { AdsApiError, postJson } from "./run-client";

export type EditChatReply = { ok: true; patch: AdEditPatch; summary: string } | { ok: false; message: string };

export const EDIT_CHAT_NETWORK_MESSAGE = "We couldn't reach the server. Check your connection and try again.";
export const EDIT_CHAT_ODD_MESSAGE = "Something went wrong with that message. Try again, or use the fields in this panel.";

type Post = (url: string, body: unknown, method?: "POST" | "PATCH", signal?: AbortSignal) => Promise<unknown>;

/** Never throws except for an aborted request (the box unmounted): every other failure becomes {ok:false, message}. */
export async function askEditChat(adId: string, message: string, signal?: AbortSignal, post: Post = postJson): Promise<EditChatReply> {
  try {
    const data = (await post(`/api/ads/ads/${adId}/edit-chat`, { message }, "POST", signal)) as { ok?: unknown; message?: unknown; patch?: unknown; summary?: unknown } | null;
    if (data && data.ok === false && typeof data.message === "string") return { ok: false, message: data.message };
    if (data && data.ok === true) {
      const patch = AdEditPatchSchema.safeParse(data.patch);
      if (patch.success) return { ok: true, patch: patch.data, summary: typeof data.summary === "string" && data.summary ? data.summary : describePatch(patch.data) };
    }
    return { ok: false, message: EDIT_CHAT_ODD_MESSAGE };
  } catch (e) {
    if (signal?.aborted || (e instanceof Error && e.name === "AbortError")) throw e;
    if (e instanceof AdsApiError) return { ok: false, message: e.message };
    return { ok: false, message: EDIT_CHAT_NETWORK_MESSAGE };
  }
}
