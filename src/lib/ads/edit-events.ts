// Edit-panel funnel beacons (pure + client-safe: the panel sends them, the route validates them with the same schema).
// What they answer: how many people open the panel, whether they can edit or hit the lock, which tab they go to, whether they
// change anything, and whether the locked ones press Unlock. Saves are counted from the AdJob rows (type edit_static).
import { z } from "zod";

export const EDIT_EVENT_NAMES = ["edit_panel_opened", "edit_tab_viewed", "edit_changed", "edit_unlock_clicked"] as const;
export type EditEventName = (typeof EDIT_EVENT_NAMES)[number];
/** Same ids as EDIT_TABS in edit-panel-logic.ts (a test keeps the two in step). */
export const EDIT_EVENT_TABS = ["words", "look", "photo", "ask"] as const;

export const EditEventSchema = z
  .object({
    event: z.enum(EDIT_EVENT_NAMES),
    tab: z.enum(EDIT_EVENT_TABS).optional(),
    locked: z.boolean().optional(),
    /** How the panel was opened: the card button, or the automatic open after buying the pass. */
    source: z.enum(["button", "purchase"]).optional(),
    /** Which unlock button was pressed. */
    where: z.enum(["footer"]).optional(),
  })
  .strict();
export type EditEventInput = z.infer<typeof EditEventSchema>;

/** Fire and forget; never throws and never blocks the panel. */
export function sendEditEvent(adId: string, body: EditEventInput): void {
  try {
    void fetch(`/api/ads/ads/${encodeURIComponent(adId)}/edit-event`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    // analytics must never break the panel
  }
}
