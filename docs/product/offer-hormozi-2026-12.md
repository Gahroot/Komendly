# Offer rework, Dec 2026 (Hormozi frameworks)

Prices are unchanged: Starter $49, Ozzy Ad Department $197 ($97 first month), Growth Autopilot $497 reference ($297 founding), Agency $497. Source books (grep terms in brackets): *$100M Offers* [Value Equation, Guarantees, Naming], *$100M Money Models* [Menu, Anchor, Downsell], *$100M Leads* [lead magnet]. Master PRD §2 and §6: Ozzy is the AI growth department; the owner delegates, no human approval step on our side.

## 1. The ladder: by delegated responsibility
One sentence a buyer can repeat (`OFFER_LADDER`, `src/lib/ads/public-offer.ts`; rendered by `src/components/billing/offer-ladder.tsx` on `/pricing` and `/ads/pricing`).

| Tier | Price | Who does the work | Status |
|---|---|---|---|
| Starter | $49 | **You make it** with Ozzy's tools | for sale |
| Ozzy Ad Department | $197 ($97 first month) | **Ozzy makes it, you approve and post** | for sale |
| Growth Autopilot | $497 reference | **Ozzy does it inside your limits** | **waitlist, not buyable** |
| Agency | $497 | **You, for many clients** (capacity) | for sale |

**Autopilot decision: stays paused, shown as a waitlist anchor.** Evidence: `AUTOPILOT_ON_SALE` is false (`billing-config.ts`); the code is built, but Meta App Review for `ads_read` / `leads_retrieval` is not filed, so Ozzy cannot read results or leads for a buyer. Selling it would be an unsupported promise. Hormozi's anchor (Money Models): a visible higher price makes the $197 tier read as the sensible middle. The $497 shows as a reference price, with "not open yet, here's why". The "Join the waitlist" button writes one `autopilot_waitlist` AdsEvent per user (`POST /api/ads/autopilot-waitlist`, replay-guarded by an atomic rateLimit claim plus a findFirst); it sends nothing. No scarcity numbers, no founding-spot count while paused. Reopen: flip `AUTOPILOT_ON_SALE`; every page already switches on `AUTOPILOT_SELLING`.

**Entitlement decision: `hasTeam()` is Growth Autopilot only.** `TEAM_PLAN_KEYS` was `["autopilot","agency"]`, so Agency subscribers got the autonomous team although no Agency copy ever promised it, and it was a back door to the paused product. Agency is now defined as capacity (Ad Department features, client brands, 50x usage), and the Agency card says "You approve and post; Agency does not run ads for you" (`AGENCY_ONE_LINE`). No Agency subscriber exists, so no one loses access. Tests pin it (`billing-config.test.ts`, `team/server.test.ts`, `home-model.test.ts`, `offer-ladder.test.ts`). To give Agency the team later, change `TEAM_PLAN_KEYS` and the Agency copy in one commit.

## 2. Value equation (dream outcome x likelihood / time delay x effort)
- **Dream outcome:** ads that never go stale and a department that handles them, without becoming a marketer. Home title is now "Komendly: Your AI Ad Department for Facebook and Instagram" (`POSITIONING_TITLE`); hero and pricing H1 "Your ads handled every week: Ozzy makes them, you approve". No promised leads, sales or ROI.
- **Likelihood:** 10 free ads and a free account audit before paying; the named guarantee; the audit states what it could and could not read.
- **Time delay:** free ads in minutes, fresh ones every Monday, audit in about a minute.
- **Effort:** Ozzy makes, you approve. The ladder says exactly who does what.
- "AI ad generator" is now only a layout keyword (plus "AI ad department", "AI marketing department", "free Facebook ads audit"). Also updated: `layout.tsx` description/tagline, integrations (ChatGPT, Claude) titles/descriptions, `studio-hero`, `dream-copy`, pricing metadata. No lifecycle email said "ad generator".

## 3. The guarantee
**Ozzy's 30-Day Work Guarantee** (`ADS_GUARANTEE`, `ADS_GUARANTEE_NAME`, `ADS_GUARANTEE_WHY` in `billing-config.ts`): use Ozzy's ads for 30 days; not happy with the work, self-serve full refund of your first payment. Reason-why: the work is automated, so we would rather refund than keep money for work you did not value. Conditional on doing the work (the "use the ads" condition is asked, not code-gated, because PRD §2 forbids a human approval step). Covers delivery of Ozzy's work, never lead or sales numbers. Mechanism unchanged: once per customer/email/card (`self-refund.ts`). Wording avoids "one click" (banned by `public-copy-lint`). Every surface now imports the constants: pricing, plan highlights, launch quarter, terms, free-ads FAQs, trial upsell, hub, auto-reply, unlock and nurture emails, roofer offer, value stack, refund button, offer-intel approved texts. The Autopilot-only 7-day line is kept but points to the same guarantee.

## 4. Money-model map (Money Models)
- **Attraction:** free 10 ads (no card) + **free account audit** `/free-audit` (new).
- **Upsell/conversion:** $9 unlock of the pack, then $97 first month of Ozzy Ad Department ($197 after).
- **Continuity:** monthly plans; yearly = 2 months free.
- **Anchor:** Growth Autopilot $497 reference (waitlist). **Menu:** the ladder.
- **Downsell (cancel-save, new):** a monthly Ad Department or Agency subscriber who clicks "Thinking of cancelling?" on `/ads/billing` is offered Starter at $49 instead; "continue to cancel" opens the normal Stripe portal.
- **Guarantee:** section 3.

## 5. Free account audit (lead magnet, Leads: "give a narrow real fix for free, show the gap")
`/free-audit` (form: website, optional Facebook Page, email) -> `POST /api/free-audit` -> report at `/free-audit/report/<token>` (noindex, token = secret) + one emailed link. Built only from what exists: the Meta ads audit (engine `adlib_scan` job + `auditAds`), the homepage read and 3 drafts from `runBrandPreview`. **Honest by construction** (`AUDIT_HONESTY`): ads come from Meta's public Ad Library only; the site read is one page's HTML; the 3 drafts are quick drafts, not Ozzy's designed ads; an ad account link cannot be read; no spend/CTR/result numbers. No card. CTA -> sign-up -> 10 free ads -> existing nurture ($9 unlock, $97 first month); the audit does not enroll anyone in a list itself (nurture is keyed to accounts) and sends exactly one transactional email, which says so. Attribution: all links carry `utm_source=free_audit`; `free_audit` is a registered growth system (acquire stage), so first-touch shows in the scoreboard. Kill switch `sys_free_audit` (default OFF, in `EMERGENCY_FLAGS`); rate limits 3/IP/day and 2/email/day plus the Meta Ad Check limits; OutboundSuppression honored. Public: `/free-audit` and `/api/free-audit` in `publicPrefixes`; `free-audit` in the `next.config.ts` no-cache exclusion.

## 6. Cancel-save
Stripe pause is not supported anywhere in the repo (no `pause_collection`), so only downgrade is offered. `POST /api/ads-billing/downgrade` swaps the subscription's price to Starter, no proration (Starter starts at the next renewal). It moves no credits and creates no CreditPurchase; replay guard = atomic rateLimit claim + refusal unless the live item still carries the current plan's monthly price + Stripe idempotency key. The webhook already maps price to `adsPlan`. Event `cancel_save_downgraded`. Autopilot and yearly subscribers are not offered it (they go to the portal).

## What changed (files)
billing-config, public-offer, dream-copy, pricing-copy, offer-value, roofer-offer, auto-reply, unlock-emails, nurture, hub summary/money-model, offer-intel facts (`src/lib/...`); home, layout, terms, free-ads pages, pricing layouts, ads-pricing, studio-hero, trial-upsell, self-refund-button, integrations pages; new: offer-ladder, autopilot-waitlist, cancel-save (+button, route), free-audit (lib, server, routes, form, report, pages), systems/emergency/inventory/middleware/next.config entries; tests updated/added.

## Not done / needs the owner
- Schema: none. Everything uses AdsEvent rows (`autopilot_waitlist`, `free_audit_requested`, `cancel_save_downgraded`).
- `sys_free_audit` is OFF by default: turn it on (AdsFeatureFlag) after the engine's `ad_check` is on.
- The Scale testimonial inconsistency was not touched (not trivial).
- Waitlist people are every user with an `autopilot_waitlist` event; no email is sent to them yet.
- File Meta App Review (`ads_read`, `leads_retrieval`) before reopening Autopilot.
