# Customer organic content (Facebook Page + Instagram)

Ozzy plans, writes and (after the owner's OK, or inside an agreed policy) publishes organic posts to the **customer's own** Facebook Page and linked Instagram professional account.
Separate from Komendly's own posting (`kly/`, `src/lib/kly/social-core.ts`) and from paid ads (`MetaConnection`, `GRAPH_SCOPES`).

## Availability (say this, never more)
Meta has **not** approved Komendly's organic permissions. Until App Review passes, only people with a role on the Komendly Meta app can grant them; everyone else gets a connection that shows exactly which permissions are missing and nothing is posted. The owner UI states this (`AVAILABILITY_NOTICE`). Granted scopes are read back from `/me/permissions`, never assumed.

## Parts
| Piece | File |
|---|---|
| Schema (additive) | `OrganicConnection`, `OrganicPolicy`, `ContentPlan`, `ContentItem`, `ContentPost`, `ContentInsight` in `prisma/schema.prisma` |
| Shared rules (pure TS + zod, COPY'd to engine) | `src/lib/growth/organic/customer-{contracts,guard,planner,publish-core}.ts` |
| Engine loop: plan hourly, publish every 5 min, insights daily | `engine/src/growth/customer-organic.ts` (wired in `engine/src/main.ts`) |
| Owner server functions, OAuth | `src/lib/growth/organic/customer-server.ts` |
| API | `/api/ads/growth/organic` (GET, PATCH), `/items/[id]` (POST), `/connect`, `/callback` |
| UI | `src/components/ads/growth/growth-organic.tsx` (on the Desk, `/ads/growth`) |

## Flags and defaults
* `sys_customer_organic` (AdsFeatureFlag, in `EMERGENCY_FLAGS`): **off = dry run** (engine logs what it would plan/publish; writes nothing). `ORGANIC_DRY_RUN=1` forces dry run. `ORGANIC_REELS=1` lets the planner use 9:16 videos (off by default; reels are not live-verified for customers).
* Per workspace: `OrganicPolicy.paused` (owner pause button; agents may pause, only a signed-in human may resume), the growth desk pause (`GrowthService.status=paused`), and `channels` must be opted in (default none). Default review = `approve_each`.
* Nothing is published without: flag on, policy not paused, channel opted in, connection `connected`, scopes granted, item `scheduled` (approved by the owner, or auto-approved only under `auto_within_policy` + explicit agreement + AI review passed).

## Honesty rules
* Planner posts only facts from the owner-confirmed brief + the website facts, or a ready QC-passed ad. Skips (and records why) when it has no evidence-backed idea; `postsPerWeek` is a ceiling.
* Deterministic claims guard (`customer-guard.ts`): numbers, offers, credentials, review markers must appear in the facts; no hype; links only to the booking URL on Facebook; none on Instagram. Then the shared AI review gate (`review-gate.ts`) with the customer's brand rules. The guard runs again at publish time, so an edit cannot bypass it. An edit always returns to approval.
* Measured data only: paid ad performance (>=1000 impressions) and organic insights (>=100 reach). With one measured topic nothing is called "performing".

## Publisher safety
Claim-before-send (`ContentPost` unique per item + channel). Network/ambiguous failures -> `unconfirmed` (never retried, owner told to check the Page). Meta auth errors -> connection `needs_reconnect`, one owner email, items stay scheduled and go out after reconnect. Policy refusals are terminal. FB ok + IG failed -> item `partial`, only Instagram is retried (15 min, 60 min, max 3). A slot missed by >24h is not posted late.

## Meta permissions (Facebook Login; Page token on graph.facebook.com)
| Feature | Needs |
|---|---|
| Connect, list Pages + linked IG account | `pages_show_list`, `pages_read_engagement`, `instagram_basic` |
| Post image to the Facebook Page | `pages_show_list`, `pages_read_engagement`, `pages_manage_posts` |
| Post image to Instagram | `pages_show_list`, `pages_read_engagement`, `instagram_basic`, `instagram_content_publish` (+ ads_management/ads_read only if the Page role comes via Business Manager) |
| Facebook insights | `pages_read_engagement`, `read_insights` |
| Instagram insights | `instagram_basic`, `instagram_manage_insights` |
The Instagram Login flow (`instagram_business_*`) is NOT used. Requires a Professional IG account linked to the Page. Needs Advanced Access (App Review) for non-role users. Callback URL `…/api/ads/growth/organic/callback` (or `META_ORGANIC_REDIRECT_URI`) must be a Valid OAuth Redirect URI of the Meta app.

## Not built
Carousels, Stories, text-only posts, comment/message replies, Meta-side scheduling, personal profiles. Insight metric names are unverified against a live account (Meta has deprecated several page metrics); unknown metrics are ignored and shown as "not available".

## Production rollout
Backup, additive `prisma db push`, `node scripts/prisma-generate.mjs` in `engine/` and `kly/`, deploy web + engine + kly together. Turn on `sys_customer_organic` only for a test workspace first (app-role user), watch the dry-run logs.
