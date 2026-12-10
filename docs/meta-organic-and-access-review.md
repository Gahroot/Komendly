# Meta organic permissions + Marketing API access tier: filing package

Prepared 2026-12-10 (docs only). **Nothing in this file has been filed, and nothing is claimed as approved unless Meta's dashboard
shows it.** History of the first two submissions stays in `docs/meta-app-review.md` and `docs/meta-permissions-results-leads.md`;
the register of everything waiting on someone outside the codebase is `docs/ops/external-blockers.md`.

Code was read on 2026-12-10. Other workers are building delegated campaign management, lead backfill and customer organic
publishing in parallel; each "ships when" line below says what must be true in code before the filing, so re-check the code that day.

## 0. Status board

| Bucket | Permissions / features | State |
|---|---|---|
| **A. Held (stated by founder, verify in App Dashboard)** | `ads_management`, `business_management`, `pages_show_list`, `pages_read_engagement`, `pages_manage_ads` | Founder says Meta approved these on 2026-12-09. **The repo has no proof**; newest repo status text is 2026-11-19 ("Review in progress", `docs/meta-app-review.md` §8). Open App Dashboard → App Review → Permissions and Features and confirm each shows Advanced Access before relying on it. |
| **B. Can file now** | `ads_read`, `leads_retrieval`, `pages_manage_metadata` (submission #2) and the **Marketing API Access Tier** upgrade | Code exists and is demonstrable (§3, §4). Not filed. Needs the prerequisites in §3.0. |
| **C. File after the feature ships** | `pages_manage_posts`, `instagram_basic`, `instagram_content_publish`; conditionally `read_insights`, `instagram_manage_insights` | Customer organic publishing is in progress. As of reading, only schema models exist (`OrganicConnection`, `OrganicPolicy`, `ContentPlan`, `ContentItem`, `ContentPost`, `ContentInsight` in `prisma/schema.prisma`, uncommitted); no customer connect route or publisher exists. Komendly's own-page flow (`src/lib/kly/social-connect.ts`) is admin-only. |
| **D. Not requesting (not built)** | `pages_manage_engagement`, `instagram_manage_comments`, `pages_messaging`, `instagram_manage_messages`, `pages_read_user_content`, `ads_mcp_management`, all `instagram_business_*`, others in §6 | No code uses them. Requesting them would be rejected as unused (Meta reviews only what the screencast shows) and breaks the "no blanket access" rule in PRD §8. |

## 1. Sources checked (Meta developer docs, read 2026-12-10)

All via a real browser session, because `developers.facebook.com` returns HTTP 400 to plain fetch.

1. Permissions reference (page updated Dec 9, 2026): https://developers.facebook.com/docs/permissions
2. Marketing API authorization, access levels and Access Tier (updated May 5, 2026): https://developers.facebook.com/docs/marketing-api/overview/authorization
3. Features reference, Marketing API Access Tier (updated Nov 20, 2026): https://developers.facebook.com/docs/features-reference
4. App Review overview, submission limits (updated Nov 20, 2026): https://developers.facebook.com/documentation/resp-plat-initiatives/individual-processes/app-review
5. App Review submission guide, screencast rules (updated Jun 30, 2026): https://developers.facebook.com/documentation/resp-plat-initiatives/individual-processes/app-review/submission-guide
6. Facebook Login for Business, supported permissions (updated Nov 19, 2026): https://developers.facebook.com/docs/facebook-login/facebook-login-for-business
7. Instagram Platform overview, three login setups (updated Oct 29, 2026): https://developers.facebook.com/docs/instagram-platform/overview
8. Instagram API with Instagram Login (scope names): https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login
9. Instagram content publishing (updated Oct 20, 2026): https://developers.facebook.com/docs/instagram-platform/content-publishing
10. Instagram insights (updated Oct 20, 2026): https://developers.facebook.com/docs/instagram-platform/insights
11. Pages API, posts (updated Apr 17, 2026): https://developers.facebook.com/docs/pages-api/posts
12. Page Insights reference: https://developers.facebook.com/docs/graph-api/reference/page/insights
13. Lead ads retrieval (updated May 21, 2026): https://developers.facebook.com/docs/marketing-api/guides/lead-ads/retrieving
14. Messenger Platform overview, messaging window (updated Sep 28, 2026): https://developers.facebook.com/docs/messenger-platform/overview/
15. Instagram messaging API (Instagram Login), 24-hour window (updated Sep 28, 2026): https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/messaging-api
16. Business Verification: https://developers.facebook.com/docs/development/release/business-verification
17. Meta Platform Terms (§3 Data Use, §5 Service/Tech Providers): https://developers.facebook.com/terms/

Not verifiable from docs: how long review takes today (Komendly's own dashboard said "up to 20 days" on 2026-11-19) and what the
App Dashboard shows for this app. Both need Nolan.

## 2. What the docs settle

**2.1 Our login flow is Facebook Login (Page-linked), so use the `instagram_*` / `pages_*` scopes, not `instagram_business_*`.**
Meta lists three Instagram setups (source 7): Unified Login (recommended for new integrations), Instagram Login (`instagram_business_*`
scopes, `graph.instagram.com`, "cannot access ads or tagging", source 8) and Facebook Login (`instagram_*` + Page permissions, Page
required). Komendly already runs Facebook Login for Business for ads, ads must run from a Facebook Page, and the Komendly-own organic
flow already reads the Instagram account through the Page (`/me/accounts` → `igUserId`, `src/lib/kly/social-connect.ts`). Facebook Login for
Business supports every permission we would request (source 6). Staying on it reuses `pages_show_list` / `pages_read_engagement` and
avoids a second login product, token type, host and review. **Decision: do not request any `instagram_business_*` scope.** Revisit only if
customers without a Facebook Page must be served; then Unified Login is Meta's recommendation.
Note for the record: Meta's insights page names `instagram_business_manage_insights` for Instagram Login, but the permissions reference has
no entry for it (only basic, content_publish, manage_comments, manage_messages exist there). Another reason not to build on it.

**2.2 Marketing API tier names changed.** Source 2: "Standard Access" tier is now **Limited access**, "Advanced Access" is now **Full access**;
the Full-access threshold dropped from 1,500 to **500** successful Marketing API calls in the past 15 days, with an **error rate under 15% in
the last 500 calls**. The older repo wording "Ads Management Standard Access" (`docs/meta-app-review.md` intro of §1) means this tier. Limited
tier is for development only; Full gives lighter rate limits, Business Manager APIs and 10 system users (source 2).
Separate concept: permission *access levels* (Standard vs Advanced). Advanced needs App Review plus Business Verification (sources 2, 7, 16).

**2.3 Permission dependencies (source 1).**
`leads_retrieval` depends on `ads_management`, `ads_read`, `business_management`, `pages_manage_ads`, `pages_read_engagement`, `pages_show_list`
and the Marketing API Access Tier feature. `pages_manage_posts` depends on `pages_read_engagement`, `pages_show_list`.
`instagram_content_publish` depends on `instagram_basic`, `pages_read_engagement`, `pages_show_list`. `instagram_basic` depends on
`pages_read_user_content` + `pages_show_list` in the reference table. `read_insights` depends on `pages_read_engagement`, `pages_show_list`.
`pages_manage_metadata` depends on `pages_show_list`. **Gap to check:** the reference lists `pages_read_user_content` as an `instagram_basic`
dependency, but the Instagram publishing guide (source 9) lists only `instagram_basic`, `instagram_content_publish`, `pages_read_engagement`
(+ `ads_management`/`ads_read` when the user's Page role comes via Business Manager). Follow the guide; if the dashboard blocks `instagram_basic`
until `pages_read_user_content` is added, stop and ask: it would then need its own justification (reading user content on the Page), which we
do not have.

**2.4 Submission mechanics (sources 4, 5).**
- Meta allows 3 submissions in progress per developer and per business portfolio, 15 per rolling 30 days. Combine what one use case needs into one submission.
- "Request advanced access" stays greyed out until at least one successful API call with that permission is logged (call made within 30 days before submitting; logging takes up to 2 days; Graph API Explorer calls count).
- Every requested permission needs its own screen recording (1080p+, English, captions, no audio needed) showing the user granting it and the app using it. Reviewers follow the recording. If they cannot test it, they reject that permission, and an inaccessible app rejects the whole submission.
- Changing the app's basic settings after submitting may force re-review. Don't edit the app while a submission is open.

**2.5 Messaging window rules (sources 14, 15), for the "not requesting" list.** A person must message the Page or Instagram account first. Standard window is 24 hours from the user's last qualifying action (up to 7 days after a first message from a Click-to-Messenger / Click-to-Direct ad). Outside it only approved templates/tags apply. Komendly has no inbox, so nothing here is requested.

**2.6 Page Insights (source 12).** Needs `read_insights` + `pages_read_engagement`, a Page token from someone with the ANALYZE task, Pages with 100+ likes/followers for data, and many metrics were removed on June 15, 2026 (invalid-metric error). Any insights reader must use only metrics still listed in the reference.

**2.7 Instagram publishing limits (source 9).** JPEG only; media must be on a public URL; 100 API-published posts / 24h per account; Page Publishing Authorization (PPA) must be complete or publishing is blocked; Stories only for business accounts; Reels via `media_type=REELS`.

**2.8 Facebook Login for Business behaviour (source 6).** "All permissions that your app asks for during login must be granted by your app user or your app won't be granted any permissions." So do **not** add organic scopes to the existing paid-ads configuration (`META_LOGIN_CONFIG_ID`): an owner who only wants ads would be forced to grant organic access. Create a **separate configuration** for the organic connect (the organic worker's connect route must read its own env var, like `KLY_SOCIAL_LOGIN_CONFIG_ID` does for the own-page flow). Prod ads login currently has `META_LOGIN_CONFIG_ID` unset (classic `scope=`, `docs/meta-app-review.md` §1 #7); the classic dialog lets people decline individual scopes, which is what `OrganicConnection.grantedScopes/declinedScopes` expects.

## 3. Submission #2 (file now): `ads_read`, `leads_retrieval`, `pages_manage_metadata`

Meaning of "now": the code exists in `main` (`engine/src/jobs/team-ops.ts`, `src/lib/ads/leads/`, `src/app/api/meta-webhooks/leadgen/route.ts`,
`engine/src/growth/meta-results.ts`). Every sentence in the use-case text below was checked against that code on 2026-12-10. One text
decision is open (§3.5).

### 3.0 Prerequisites (all must be true before pressing Submit)
1. Dec 9 approval confirmed in the dashboard (bucket A), especially `ads_management`, `pages_manage_ads`, `business_management`, since `leads_retrieval` depends on them (§2.3).
2. At least one successful API call per requested permission within 30 days: `ads_read` (insights GET), `leads_retrieval` (`GET /{leadgen_id}` with the Page token), `pages_manage_metadata` (`POST /{page-id}/subscribed_apps`). Run a real team launch on the AI Consulting account (act_838454441892655), spend limit within the founder's $10/day proof ceiling. Wait ~2 days for Meta to log the calls.
3. Env on the environment used to record: `META_EXTRA_SCOPES=ads_read,leads_retrieval,pages_manage_metadata` (`src/lib/ads/meta/core/oauth.ts`; ignored if `META_LOGIN_CONFIG_ID` is set, then add the three scopes to that configuration), `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN`, `ADS_TOKEN_KEY`, `LIFECYCLE_EMAIL_SECRET`, flags `sys_lead_alerts`, `sys_team_ops` on. Webhook set up as in `docs/meta-app-review.md` §9 checklist (object Page, field `leadgen`, URL `https://www.komendly.com/api/meta-webhooks/leadgen`).
4. Consent screen shows all 8 permissions (5 held + 3 new) after a fresh Disconnect.
5. Business Verification is attached to the app's business and its legal name matches the privacy-policy controller (§8, item 2).
6. Reviewer workspace: paid plan, team mandate ready, Meta test account with a role on a Page and an ad account (§3.4).
7. Do not edit app settings during review (§2.4). Submit when no other submission would exceed 3 in progress.
8. Marketing API Access Tier: see §5; ask in the same submission session.

### 3.1 `ads_read`
**Use-case text.** Komendly runs Facebook and Instagram lead ads for local businesses as a managed service. The business owner connects their own ad account and sets a monthly limit. Every day we read ad-level insights (spend, impressions, clicks, leads, cost per lead, status) for the ads Komendly created, and only those. We use them to keep spend under the owner's limit, pause ads that spend without producing leads, and show the owner their real numbers on the Komendly dashboard and in a weekly email. We never sell or share this data, and we use it only for that owner's account.
**Data-use explanation.** Data: ad-level insight numbers and ad status. Purpose: spend protection, optimisation and reporting for the same business, never another customer (Platform Terms §5.b: Platform Data kept separate per Client, used only for the Client's purpose). Storage: Komendly database (Vercel/Railway processors); numbers in the report shown to that owner only. Deletion: with the workspace or on request (`/privacy#meta-data`). *Before filing, confirm whether any insight number is sent to an AI model; if yes, name that provider as a service provider (Platform Terms §5.a).*
**Honest technical note.** The weekly results code reads insights successfully with `ads_management` alone (commit 57e5934, "checked live 10 Dec 2026"), so `ads_read` is not strictly required for the calls we make. It is still correct to file: Meta's reference names `ads_read` as the Insights permission, and it is a listed dependency of `leads_retrieval`. If Nolan prefers the smallest ask, the alternative is to omit `ads_read` and file `leads_retrieval` + `pages_manage_metadata`; but then leads_retrieval's dependency list is not fully met, so the recommendation is to file it.
**Reviewer workflow.** 1) Log in as the reviewer (§3.4). 2) Open `/ads/team`, connect Meta (consent lists `ads_read`). 3) Pick the ad account and Page. 4) Open the dashboard/results card: spend, impressions, clicks, leads, cost per lead per ad. 5) Compare with Ads Manager.
**Screencast shots.** (a) consent screen with `ads_read` readable; (b) team page after launch; (c) results card with the numbers; (d) Ads Manager side by side with matching numbers; (e) weekly email with the same section. Meta's reference asks to show metrics "such as Impressions, Conversions, Spend, Clicks, and Reach" displayed in the app, so show at least spend, impressions, clicks.

### 3.2 `leads_retrieval`
**Use-case text** (use §3.5 to finish it). When someone submits the instant form on an ad Komendly runs for a business, Meta sends a `leadgen` webhook. We read that lead (name, email, phone if asked, ZIP and the answers to the business's questions) with the Page access token, store it once so it is never processed twice, show it on the owner's dashboard and email it to the owner within a minute. Leads are deleted after 180 days or when the owner deletes them. The lead remains in Meta's Leads Center. [§3.5 sentence about contacting the lead goes here.]
**Data-use explanation.** Komendly acts for the business as its tech provider: lead data is used only for that business's follow-up (Platform Terms §5.b), kept per workspace, never sold, never shared outside the owner and the processors named in the privacy policy. Lead answers are masked before any AI wording check (`mask` in `src/lib/ads/leads/alert.ts`). Retention 180 days (`src/lib/ads/leads/retention.ts`, engine job `lead-retention`). Meta's reference allowed usage covers contacting the person who filled the form and CRM-style pulling on behalf of advertisers (source 1, 13).
**Lead backfill (only if the in-progress worker ships it before filing).** One more sentence is true then: "If a webhook is missed, we read the form's leads in bulk (`GET /{form-id}/leads`) and store any we don't already have, without emailing them again." Verify the function exists in `src/lib/ads/leads/` first; as of 2026-12-10 it does not (only `leadgen_forms` creation exists, `src/lib/ads/meta/core/team-graph.ts:123`). Meta's lead-read rate limit is 200 × 24 × (leads created in the past 90 days) per Page per 24h (source 13).
**Reviewer workflow.** 1) Reviewer connects Meta (consent lists `leads_retrieval`). 2) Team launch creates the lead form and campaign. 3) Reviewer opens https://developers.facebook.com/tools/lead-ads-testing, picks the Page and form, submits a test lead. 4) Inbox shows "New lead from your Meta ad: <name>" within a minute; dashboard shows the lead. 5) Re-submit/retry: no second email, no second row.
**Screencast shots.** The script in `docs/meta-permissions-results-leads.md` (leads_retrieval) and `docs/meta-app-review.md` §9 steps 6-7, plus the Leads Center link.
**Reviewer-side caveat (source 13).** If the Page's Leads Access Manager is customised, only people granted lead access can read leads. The test Page's reviewer account must have lead access.

### 3.3 `pages_manage_metadata`
**Use-case text.** When the owner launches the managed service, Komendly subscribes our app to the `leadgen` field of the Page the owner chose (`POST /{page-id}/subscribed_apps`, `subscribed_fields=leadgen`). Without it no lead events reach us and the owner's leads would not be delivered. We subscribe only the Page the owner selected, only to `leadgen`, and we do not read or change other Page settings.
**Code evidence.** Called at launch: `engine/src/jobs/team-ops.ts:293` → `subscribePageToLeadgen` (`src/lib/ads/leads/alert.ts:50`). On failure the team records a visible "Couldn't switch on instant lead emails yet" action.
**Reviewer workflow / screencast.** Connect (consent shows the permission), launch, then Graph API Explorer `GET /{page-id}/subscribed_apps` showing Komendly with `subscribed_fields: leadgen`. Meta's required demonstration: "how your app user subscribes to webhook events" (source 1), so show the launch click, then the subscription proof.

### 3.4 Test accounts and roles for #2
- Komendly reviewer login: `meta-reviewer@komendly.com` (password in `~/.config/meta-ads/reviewer.env`, never in git). Workspace on the comped Ad Department plan, `meta_publish:<ws>` flag on (`docs/meta-app-review.md` §8). For #2 also: a team mandate ready to launch (ZIP codes, monthly limit e.g. $300, lead email, authorization box) and `sys_team_ops` on.
- Meta side: the reviewer uses their own Facebook account, which needs a role on a Page and an ad account that can run lead ads; Meta's reviewers need a Facebook user who can advertise on the ad account and on the Page (source 13). Give instructions for creating a throwaway Page and ad account; state in the test instructions that the launch creates objects PAUSED and the engine activates them, and that the monthly limit and a Meta campaign `spend_cap` bound any spend.
- App roles: Nolan Admin; the recording account must be an app admin/tester until approval.
- Run files are deleted after 7 days: generate the run right before submitting.

### 3.5 Decision needed before filing: does Komendly contact the lead?
The existing text (`docs/meta-permissions-results-leads.md`, `docs/meta-app-review.md` §9) says "Komendly never contacts the lead". The code can: `webhook → mirrorMetaLead → GrowthOpportunity → pipeline` (`src/app/api/meta-webhooks/leadgen/route.ts`, `src/lib/owner-growth/results-server.ts:81`, `src/lib/owner-growth/pipeline.ts:262`) emails Ozzy's first reply to the lead when the workspace has the growth service and `sys_inquiry_reply` is on. Meta's allowed usage includes contacting the lead, so this is fine to disclose, but the text must match reality:
- **If `sys_inquiry_reply` stays off for Meta leads (or the reviewer workspace has no growth service):** the "email to the owner only" wording is true. Keep it, and keep the flag off until approval.
- **If it is on in prod:** replace with: "On the owner's behalf, and only if the owner turned on automatic replies, Ozzy sends one email reply to the lead (reply-to is the owner), with an opt-out link; Komendly never calls or texts leads." Then show that reply in the screencast.
Also: the mirrored copy in `GrowthOpportunity` (name, email, phone, message) is **not** covered by `purgeOldLeads`, which only touches `MetaLead` and the Lead Desk line. The "deleted after 180 days or when the owner deletes it" promise would be untrue for that copy. Fix in code (or stop mirroring) before filing; flagged in the delivery report.

## 4. Organic submission #3 (file after the feature ships)

**Ships when** (all checked in code on the filing day; each is a Meta screencast requirement): a customer can connect their own Page + linked Instagram account through a Facebook Login configuration separate from the paid one (§2.8), choose the Page, and see the granted scopes; Ozzy drafts a post and the owner approves it (`OrganicPolicy.review = approve_each` default); the post publishes to the Facebook Page and Instagram feed through the live API; the owner can **edit and delete** a post from Komendly (Meta's pages_manage_posts screencast asks for "creates, edits, and deletes"; if only create/schedule exists, build edit/delete first or the permission will be rejected); Disconnect revokes the grant and deletes the stored token; `sys_customer_organic` flag on for the reviewer workspace.
Prerequisites common to all: Page Publishing Authorization complete on the test Page (§2.7); test Instagram professional account linked to the test Page; one successful call per permission (§2.4); a Komendly reviewer with `OrganicConnection` ready or a clean state to connect; the same business verification and branding as #2. Bundle #3 in one submission (§2.4).

### 4.1 `pages_manage_posts`
**Use-case text (draft, confirm against shipped code).** Komendly's Ozzy writes Facebook posts for a business from that business's own evidence (its offers, ads and results). The owner connects their Page, reviews each post in Komendly and approves it (or, if they chose it, lets posts within their written policy publish automatically). Komendly then publishes the post, photo or video to that Page (`/{page-id}/feed`, `/photos`, scheduled with `scheduled_publish_time`), and lets the owner edit or delete it. We only post to the Page the owner chose and never comment, message or post anywhere else.
**Data use.** Page id, name, Page token (sealed with `ADS_TOKEN_KEY`), the post content we created, and the resulting post id. Nothing from the Page's audience is read. Deleted on Disconnect.
**Reviewer workflow.** Log in → Organic page → Connect Facebook Page (consent lists `pages_manage_posts`) → pick Page → create/approve a post with a photo → Publish → open the Page and show it → Edit in Komendly → show the edited post → Delete → show it gone.
**Screencast shots.** consent screen; Page picker; approval screen; published post on facebook.com; edit; delete.

### 4.2 `instagram_basic`
**Use-case text.** To publish to the Instagram professional account linked to the owner's Page we need its id and username, so we can show the owner which account will post and publish to the right one. We read only the username and id.
**Reviewer workflow / shots.** Show the full Facebook login granting it (Meta requires the complete login process), then the Komendly screen showing the account username and id.

### 4.3 `instagram_content_publish`
**Use-case text.** Ozzy creates organic Instagram photo and Reel posts for the business. After the owner approves, Komendly creates a media container (`/{ig-id}/media`) and publishes it (`/{ig-id}/media_publish`) on the owner's Instagram professional account, within Instagram's 100-posts-per-24h API limit. We do not edit or delete other media, comment or message.
**Reviewer workflow / shots.** Connect → choose Instagram channel in the policy → approve a post with caption and hashtags → Publish → show the post in the Instagram app feed (Meta's requirement: "create a new photo post and publish to the business user's Instagram feed" and show caption/hashtags). Use a JPEG image; PPA must be done.

### 4.4 Conditional: `read_insights` and `instagram_manage_insights`
Request only if the shipped organic feature **reads and shows** post/account performance to the owner. The schema has `ContentInsight` ("latest measured performance of a published post, only what the granted scopes allow"), but no reader exists yet. If it ships, the use case is: "show the owner how the Page / Instagram posts Komendly published performed, so Ozzy picks better next posts." Shots: retrieve and display insight metrics in Komendly next to the same metrics in Meta's native insights. Use only metrics still valid after the June 15, 2026 deprecations (§2.6) and note the 100-follower minimum on test accounts. If the feature stays "publish only" with no performance display, **do not request them** (they move to §6).

### 4.5 Test accounts for #3
A Facebook account that can perform CREATE_CONTENT, MANAGE and MODERATE tasks on a test Page (source 11), a test Instagram professional (business) account linked to that Page and PPA-complete, a Komendly reviewer workspace on a plan that includes organic, and app role for the recording account until approval.

## 5. Marketing API Access Tier upgrade (Limited → Full)
**Eligibility (source 2).** Meta states the app must have 500+ successful Marketing API calls in the past 15 days and under 15% errors in the last 500 calls, and the same requirements are applied to keep Advanced status. Business Verification is required for Advanced Access. Komendly: Business "Home Sales TV" (850028653548456) was verified as of 2026-11-19; tier was Limited (~5.2K calls) then; **upgrade never requested** (`docs/meta-app-review.md` §7-8). The real counters are only visible in App Dashboard → App Review → Permissions and Features → Marketing API Access Tier (+ Upgrade). Check them first.
**How.** Click **+ Upgrade** on that feature (source 2); it is requested as a feature with `ads_management` / `ads_read` (source 3). If the button is unavailable, the dashboard shows what is missing.
**Volume plan.** The live team launch for #2 and ordinary daily team-ops/results polling should reach 500 calls; if the 15-day window is short, extra read-only calls (insights, campaign status) from the Komendly own-account run count. Do not generate synthetic calls that fail: the error rate matters.
**Request text.** "Komendly is a SaaS that creates, runs and reports on Facebook and Instagram lead ad campaigns for small businesses that connect their own ad account and set a monthly spend limit. We use the Marketing API to create campaigns, ad sets, ads and lead forms, activate and pause them, and read ad-level insights, for ad accounts our customers own and have authorized. We need higher rate limits and unlimited ad-account management because each customer's ad account is polled every 15 minutes for budget safety and daily for optimisation, and each customer's weekly report reads insights. The permissions this tier is requested with are `ads_management` and `ads_read`; Business Verification is complete for the app's business."
**Claims that stay gated until the dashboard shows Full:** "works at scale for any number of customer accounts" and anything promising continuous 15-minute budget protection across many customers; Business Manager API features (system users beyond 1+1 on Limited).

## 6. Do not request until built

| Permission | Why not now | Request when (trigger) |
|---|---|---|
| `pages_manage_engagement`, `pages_read_user_content`, `instagram_manage_comments`, `instagram_manage_engagement` | No comment reading, replying, hiding or liking code anywhere in `src`/`engine`/`kly` (grep 2026-12-10). | A comment moderation / reply feature exists with owner controls and a screencast can show create/update/delete comment (source 1). |
| `pages_messaging`, `instagram_manage_messages`, `pages_utility_messaging`, `marketing_messages_messenger` | **No inbox is being built.** No Messenger/Instagram DM receive or send code exists. | A real inbox exists: inbound webhook handling, 24h/7-day window enforcement (§2.5), human handoff, test of sending to an Instagram user and viewing it. |
| `instagram_business_basic`, `_content_publish`, `_manage_comments`, `_manage_messages`, `_manage_insights` | Instagram Login scopes; we use Facebook Login (§2.1). `_manage_insights` isn't even in Meta's permission reference. | Only if the product adds Instagram Login for accounts without a Page. |
| `ads_mcp_management` | Default publish mode is graph; Meta's MCP server needs this at Advanced Access and has no upload tool (`src/lib/ads/meta/core/factory.ts`). It stays in `MCP_SCOPES` only for MCP mode. | If the product switches to Meta's hosted ads MCP. |
| `publish_video` | In Meta's reference it is for **live video** only; Page video posting uses `pages_manage_posts`. | Never, unless live streaming. |
| `instagram_manage_contents` | Deleting Instagram media. Not built. | If in-app delete of Instagram posts is built. |
| `read_insights` / `instagram_manage_insights` | See §4.4. | When a performance reader ships. |
| `catalog_management`, WhatsApp scopes, Threads, `attribution_read`, etc. | Out of scope. | n/a |

## 7. Record of what is and isn't approved

- **Dec 9, 2026 (stated by founder, verify in App Dashboard):** Meta approved the core paid permissions `ads_management`, `business_management`, `pages_show_list`, `pages_read_engagement`, `pages_manage_ads` (submission #1, filed 2026-11-19, `docs/meta-app-review.md` §8; also `public_profile` renewal). The repo has no evidence; the Meta permissions reference page itself changed on Dec 9 but proves nothing about this app. Until verified, product claims depending on public (non-app-role) connections stay gated (`docs/ops/external-blockers.md` EB-01).
- **Submission #2** (`ads_read`, `leads_retrieval`, `pages_manage_metadata`): **not filed** (drafted 2026-11-22). Until approved they work only for app-role users via `META_EXTRA_SCOPES`.
- **Marketing API Access Tier:** Limited as of 2026-11-19; upgrade not requested.
- **Organic (#3):** not filed; features unbuilt.
- **Prior rejections:** `pages_show_list` and `pages_read_engagement` showed "App Review rejected" (an earlier, 2025 submission) on 2026-11-19. The founder says they are now approved; the dashboard must confirm, and App Review → Requests holds the old rejection reasons.

## 8. Discrepancies found (docs vs code vs Meta)

1. `docs/meta-permissions-results-leads.md` "Notes for the coordinator" says `subscribePageToLeadgen` is not wired. **Stale:** it is called at launch, `engine/src/jobs/team-ops.ts:293`.
2. Verified business is "Home Sales TV" (850028653548456); the privacy policy controller is Grout Global LLC and the app was Prestyjco. Confirm in Business Settings that the verified business legal entity is the one in the privacy policy / app basics, or reviewers can reject on identity mismatch.
3. Lead-use text says "never contacts the lead"; the owner-growth pipeline can email leads (§3.5). And the `GrowthOpportunity` copy is outside the 180-day purge.
4. `src/lib/ads/meta/core/oauth.ts:6` comment says "graph mode never reads insights"; insights are now read (`src/lib/ads/results/insights.ts`, `engine/src/growth/meta-results.ts`) with `ads_management`. Comment is stale (code file, not edited here).
5. Docs call the tier "Standard Access"; Meta renamed it Limited/Full and lowered the threshold to 500 calls (§2.2).
6. `docs/ops/owner-dependencies.md` says the Claude connector is "Submitted"; `docs/ai-assistants/` (19-21 Nov) says "package ready, not submitted". Status unknown (see external-blockers EB-09).
7. `docs/meta-app-review.md` §9 shows a 15-minute team launch with real spend; `OrganicConnection` comment in the schema says organic permissions are unapproved and only app-role users can grant them: consistent, but means no customer can use organic until #3 is approved.

## 9. Actions only Nolan can take

1. Log in to the Meta App Dashboard (app 1118842096830576) → App Review → Permissions and Features: confirm Advanced Access on the five Dec 9 permissions, note the Marketing API Access Tier counters, check Business Verification legal name.
2. Decide §3.5 (does Komendly email leads?) and whether to include `ads_read` (§3.1).
3. Record the #2 screencast (reviewer account, real Meta test accounts; needs his Facebook login + 2FA) and file submission #2 + the tier upgrade request in the dashboard.
4. After the organic feature ships and is deployed: record the #3 screencast (Facebook and Instagram test accounts) and file it.
5. Answer Meta's review emails (they go to nolan@prestyj.com per `docs/ai-assistants/README.md`).
Everything else (flags, env, test runs, text) can be prepared by the coordinator.
