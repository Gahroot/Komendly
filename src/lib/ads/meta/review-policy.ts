/** Server-only configuration. A configured review workspace remains spend-disabled even if other settings are incomplete. */
export function isMetaLeadReviewWorkspace(workspaceId: string): boolean {
  return Boolean(workspaceId && workspaceId === process.env.META_LEAD_REVIEW_WORKSPACE_ID?.trim());
}

export const META_LEAD_REVIEW_PATH = "/ads/growth/meta-review";
export const META_LEAD_REVIEW_STATE = "lead-review.";
export const META_LEAD_REVIEW_SCOPES = ["pages_show_list", "pages_read_engagement", "leads_retrieval", "pages_manage_metadata"] as const;

export function reviewTarget() {
  const workspaceId = process.env.META_LEAD_REVIEW_WORKSPACE_ID?.trim();
  const ownerId = process.env.META_LEAD_REVIEW_OWNER_ID?.trim();
  const pageId = process.env.META_LEAD_REVIEW_PAGE_ID?.trim();
  const formId = process.env.META_LEAD_REVIEW_FORM_ID?.trim();
  if (!workspaceId || !ownerId || !pageId || !formId || !/^\d+$/.test(pageId) || !/^\d+$/.test(formId)) return null;
  return { workspaceId, ownerId, pageId, formId };
}
