import { prisma } from "@/lib/prisma";
import { forwardAdsEventToMeta } from "@/lib/ads/meta-forward";
import { founderAlert } from "@/lib/ads/founder-alert";

export type AdsEventName =
  | "signed_up"
  // AI assistants (growth system ai_assistant): MCP tool call over an OAuth connection / a user allowed a new app connection
  | "assistant_tool_called"
  | "assistant_connected"
  | "trial_started"
  | "extraction_shown"
  | "extraction_retried"
  | "run_confirmed"
  | "first_ad_ready"
  | "run_completed"
  | "export_downloaded"
  // Someone opened a signed save link (left Facebook's in-app browser); saves from it are export_downloaded with props.via "save_link".
  | "save_page_opened"
  // Phone "Save your ads" screen opened (normal phone browser; props.canShare); saving writes export_downloaded kind "phone" + method.
  | "save_screen_opened"
  | "checkout_started"
  | "paid_converted"
  | "churned"
  | "upsell_shown"
  | "upsell_accepted"
  | "upsell_declined"
  | "downsell_shown"
  | "downsell_accepted"
  | "renewed"
  | "visit_landed"
  | "visit_engaged"
  | "trial_domain_blocked"
  | "trial_blocked"
  | "purchased"
  // Offer placements (props.placement: early_offer = buyable Launch Quarter under the first ready ads | early_ready (legacy preview) | trial_done | post_download | locked_bonus | unlock_pack)
  | "offer_nudge_shown"
  | "offer_modal_shown"
  | "offer_dismissed"
  | "offer_clicked"
  // Founder reopened the launch offer for this workspace (props.until ISO, props.reason)
  | "offer_extended"
  | "locked_bonus_shown"
  | "locked_asset_refused"
  // engine: trial bonus ads finished after the run completed
  | "bonus_ready"
  // Ozzy Ad Department bonuses (props.program = "ad_department", props.kind)
  | "bonus_viewed"
  | "bonus_hook_used"
  // Partner program + Ad of the week (admin_* = admin actions, props.actorId)
  | "partner_applied"
  | "admin_partner_approved"
  | "admin_partner_rejected"
  | "admin_partner_paid"
  | "feature_consented"
  | "feature_withdrawn"
  | "admin_feature_shortlisted"
  | "admin_feature_featured"
  | "admin_feature_declined"
  | "admin_outreach_gift"
  // Give 10, get 10 (referrals) + gift packs. gift_ready / referral rewards are emitted by the engine.
  | "referral_landed"
  | "referral_signed_up"
  // 7-day free week with a card (week-trial.ts): claimed at checkout (one per workspace), reminder sent before the first charge
  | "week_trial_started"
  | "week_trial_reminded"
  | "referral_free_month_claimed"
  | "gift_created"
  | "gift_viewed"
  | "gift_shared"
  // A gift recipient passed Ozzy on to another business from /gift/<token> (props.giftId, channel; public beacon)
  | "gift_passed_on"
  | "gift_claimed"
  | "gift_ready"
  // Ozzy Studio funnel (studio_render_delivered + studio_first_render are emitted by the engine)
  | "studio_session_started"
  | "studio_remix_started"
  | "studio_free_blocked"
  | "studio_message_sent"
  | "studio_upload"
  | "studio_launch_started"
  | "studio_render_delivered"
  | "studio_first_render"
  | "studio_paywall_shown"
  | "studio_offer_viewed"
  | "studio_checkout_started"
  | "studio_share_created"
  | "studio_share_viewed"
  | "studio_invite_sent"
  | "studio_invite_claimed"
  | "studio_invite_rewarded"
  // Ads trial -> Studio bridge (flag studio_bridge): props.placement, clicked also adKind
  | "studio_bridge_shown"
  | "studio_bridge_clicked"
  // Ozzy Ad Coach (coach_ready is emitted by the engine; upsell_shown props.reason: trial | free_used)
  | "coach_upload"
  | "coach_ready"
  | "coach_more_like_winner"
  | "coach_upsell_shown"
  // Pricing pages (/pricing, /ads/pricing, /ads/billing, /dashboard/billing): one per page view / plan click (props.page, signedIn, anonId)
  | "pricing_viewed"
  | "pricing_plan_clicked"
  // 30-day guarantee: the customer refunded their first payment themselves (props: reason, invoiceId, email, cardFingerprint)
  | "self_refund"
  // Komendly for agents: personal API keys (props: { via: "mcp"|"cli"|"api", keyId }; api_used once per key per day)
  | "api_key_created"
  | "api_used"
  // viral_branding: visit via a "Made with Komendly" mark (/m/<code>) or a public share page from an external referrer (props.system, surface)
  | "branded_share_visit"
  // Autopilot free tools (/tools): one per use (props.system = "free_tools", tool)
  | "free_tool_used"
  // Abandoned-checkout recovery (props.system = "checkout_recovery"; rows written directly by engine/webhooks/resume route)
  | "recovery_email_sent"
  | "recovery_clicked"
  | "checkout_recovered"
  // Churn & failed-payment win-back (props.system = "winback"; rows written directly by engine/webhooks/link route)
  | "payment_failed"
  | "winback_email_sent"
  | "winback_clicked"
  | "payment_recovered"
  | "winback_recovered"
  | "churn_reason"
  // Shopify App Store (props.system = "shopify", shop)
  | "shopify_installed"
  | "shopify_uninstalled"
  | "shopify_charge_activated"
  // Guided Publish to Meta (props.step | props.code; meta_activated props.campaignId)
  | "meta_step_viewed"
  | "meta_readiness_issue"
  | "meta_activated"
  // Ozzy's AI marketing team (prd.md R8; TEAM_EVENTS in src/lib/ads/team/contracts.ts)
  | "team_hired"
  | "team_meta_connected"
  | "team_authorized"
  | "team_launched"
  | "team_first_lead"
  | "team_paused"
  // Founding setup (before Meta App Review): owner says they added Komendly's Business as a partner (props.businessId)
  | "partner_access_requested"
  // Trade landing pages (/free-ads/roofers): one per workspace, props.trade + props.via (signup | run_start). Read by workspaceTrade().
  | "trade_tagged"
  // Edit panel funnel (props.adId, locked, tab, source). Saves/undos are AdJob rows (edit_static); downloads are export_downloaded; the pass click is checkout_started placement editor_paywall.
  | "edit_panel_opened"
  | "edit_tab_viewed"
  | "edit_changed"
  | "edit_unlock_clicked";

/** Fire-and-forget funnel event. Never throws. Optional `id` claims the row atomically before side effects (Meta CAPI / founder alerts). */
export async function trackAdsEvent(
  name: AdsEventName,
  data: { id?: string; workspaceId?: string; userId?: string; runId?: string; props?: Record<string, unknown> } = {},
): Promise<void> {
  try {
    if (data.id) {
      await prisma.adsEvent.create({
        data: { id: data.id, name, workspaceId: data.workspaceId, userId: data.userId, runId: data.runId, props: (data.props ?? {}) as object },
      });
      const meta = await forwardAdsEventToMeta(name, data);
      if (meta) {
        await prisma.adsEvent.update({ where: { id: data.id }, data: { props: { ...(data.props ?? {}), meta } as object } }).catch(() => undefined);
      }
      await founderAlert(name, data);
      return;
    }
    // Meta CAPI for funnel steps (fire-and-forget, never throws); adds the attribution it used to props.
    const meta = await forwardAdsEventToMeta(name, data);
    const props = meta ? { ...(data.props ?? {}), meta } : data.props;
    await prisma.adsEvent.create({
      data: { name, workspaceId: data.workspaceId, userId: data.userId, runId: data.runId, props: (props ?? {}) as object },
    });
    await founderAlert(name, data);
  } catch {
    // analytics must never break the product
  }
}
