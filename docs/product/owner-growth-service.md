# Owner growth service (Ozzy for local + professional services)

Spec: Komendly Automatic Business Growth PRD (Dec 9 2026): "The owner experience", "One engine across the four setups", "Evidence and economics".
Code: `src/lib/owner-growth/`, `src/app/ads/growth`, `src/app/api/ads/growth/*`, `src/app/api/ads/inbound/[workspaceId]/[token]`.

## PRD requirement -> existing code -> gap

| PRD requirement | Exists (extend) | Gap closed here / still open |
|---|---|---|
| Owner limits (spend, area, authorization text) | `MarketingMandate` (Meta spend cap, ZIPs, exact text) | Mandate is Meta-ads only. Added `GrowthPolicy` (standing or exact, versioned, channel, recipients, message rules, spend, expiry, quiet hours, stop triggers). |
| Owner feed / audit | `MarketingAction` (role, kind, summary, evidence, `dedupeKey`) | Reused as the feed (role `leads`, kinds in `GROWTH_ACTION_KINDS`); detail lives in `GrowthActionAttempt`. |
| Normalized events (workspace, provider + object id, event vs receipt time, test/live, consent) | `MetaLead` (Meta only), Jobber mapping, Shopify follow-up `AdsEvent` rows | Added `GrowthOpportunity`. Open: map `MetaLead` / Jobber requests into it. |
| Enforceable approvals at execution time | `follow-up/policy.ts` `decideDispatch` (Shopify, no owner policy) | Added pure `enforce()` (allow / needs_approval / deny). It runs at dispatch on fresh state. |
| Recoverable actions (idempotency key, attempt, provider ref, uncertain send = review) | `follow-up/dispatch.ts` pattern (claim, `reconcileDelivery`) | Added `GrowthActionAttempt` with a unique `idempotencyKey` and a pre-send claim to `unconfirmed`. Sends are never retried automatically. |
| Pause stops queued + new dispatch | Mandate pause (Meta), follow-up workflow pause | `GrowthService.status`: pause holds open attempts. Resume runs them through the gate again. |
| Kill switch for new sending systems | `EMERGENCY_FLAGS` | Added `sys_inquiry_reply`; off/missing = dry run. |
| AI on Codex via gateway | `gatewayText` (fail closed) | Drafts use `gatewayText(purpose "inquiry_reply")`. On failure: a no-claims holding reply that always needs approval. |
| Local: inquiry -> first response or handoff (<2 min p95) | Meta lead alert emails the owner only | Workflow 1 below (inline, `after()` in the inbound route). |
| Owner view: Needs approval / Ozzy handled / Business results / Pause | `/ads/team` (Meta team, gated on the Autopilot plan, which is paused for sale) | New `/ads/growth` (any workspace member; sending needs a paid plan). |
| Results: verified vs owner-entered vs pipeline | `follow-up/outcomes.ts` (Shopify evidence) | `GrowthOpportunity.outcome*` with `outcomeEvidence` = provider or owner. Pipeline = open stages. Open: provider verification (Jobber invoice paid, Stripe). |
| 30-minute onboarding (URL -> brief -> policy -> first action) | BrandProfile extraction from URL (Ad Packs) | Built: "Get started" on `/ads/growth` (URL -> sourced brief proposal -> confirm -> connect form -> test inquiry), with milestone timestamps on `GrowthService`. |

## Design

**Records** (additive, shared Postgres; `prisma/schema.prisma`):
- `GrowthService`: one row per workspace. Holds `status` (active|paused), `inboundKeyVersion`, `brief` (zod `briefSchema`) and `notifyEmail`.
- `GrowthOpportunity`: `@@unique([workspaceId, source, sourceObjectId])`. Holds `occurredAt` vs `receivedAt`, `mode` live|test, `consent` (+ evidence), `stage`, and the outcome fields.
- `GrowthPolicy`: `scope` standing|exact and `version`. `status` is active|superseded|revoked|used. Holds the exact `approvalText`. Exact approvals bind `exactKey` + `payloadHash`, are single-use and expire after 7 days.
- `GrowthActionAttempt`: `idempotencyKey @unique` = `inquiry_first_response:<opportunityId>`. Also holds `policyVersion`, `evidence`, `payload` + `payloadHash`, `providerRef`, `mode` (dry_run|test|live) and `state`.
  States: drafted | needs_approval | approved | sent | confirmed | failed | unconfirmed, plus terminal rejected | denied.

**Gate** (`enforce.ts`, pure). These are deny, and no approval lifts them: paused, cross-workspace, unsupported channel, recipient ≠ the person who wrote in, any extra request in the model output (cc, recipients, spend, tools), opt-out or suppression, duplicate, an already-progressed stage, a live send on test data, over budget, the daily cap or failure stop trigger, and an exact approval whose payload or key changed or that expired.
These are needs_approval: no standing policy (new workspaces observe + draft), an expired or changed policy, a stale opportunity or state, quiet hours, out of area, unclear consent, message rules (price, link other than the booking URL, blocked phrase, length), and an AI or rule handoff. An unparseable policy JSON is read as the strictest rule.

**Workflow 1: website inquiry -> first response or handoff**
1. `POST /api/ads/inbound/<workspaceId>/<token>` stores the opportunity (deduped) and answers 200 (always 200: Elementor treats anything else, even 202, as a failed submission). `after()` runs `processOpportunity` (`pipeline.ts`, shared with the engine).
2. Draft: `ruleHandoff` (urgent, out of area, owner topics, phone only) plus a gateway draft grounded only in the brief. The inquiry is fenced as untrusted data.
3. `dispatchAttempt` reads fresh state and calls `enforce`.
   - deny: the attempt becomes `denied` and a feed line explains why.
   - needs_approval: the item goes to the owner queue. The owner is emailed once (internal alert).
   - allow: an atomic claim sets `unconfirmed`. The reply is sent only if flag `sys_inquiry_reply` is on and the inquiry is live. Otherwise it is recorded as `dry_run` / `test`.
   - SMTP accepted: `sent` with providerRef = our Message-ID. SMTP threw: the attempt stays `unconfirmed` (review, never retried).
4. Owner approve (optionally edited) = an exact policy for that payload, then the same gate. Reject optionally marks the person do-not-contact (suppression).

**Inbound contract**: `POST` with JSON, form-urlencoded or multipart, max 64 KB.
- Fields: `name, email, phone, zip, service, message`. Optional: `id` (dedupe), `occurredAt` (ISO or epoch s/ms; future times are ignored), `test` (true = never sent for real, excluded from results), `consent`, `source` (web_form|webhook|email_forward), `fields{}`. Common aliases are accepted (`from`, `comments`, `postal_code`...).
- An email or phone is required, and a message or service is required.
- Responses: 200 `{ok, status:"accepted"|"duplicate", opportunityId, mode}`; an HTML thank-you page for browser form posts. Errors: 401 bad link, 403 suspended, 413, 415, 422 invalid, 429 (>200 a day per workspace).
- Token = HMAC-SHA256(`GROWTH_INBOUND_SECRET`, falling back to `LIFECYCLE_EMAIL_SECRET`) over `growth_inbound:v1:<ws>:<version>`. Rotate it by incrementing `inboundKeyVersion`.

**Access**: page and API check workspace membership in the DB (`requireTeamAccess`).
- Approve or resume: owner or admin. Sending (approve / standing policy): a paid workspace (`isPaidWorkspace`).
- Standing policy and approve: signed-in human only (API keys refused in-route).
- Pause: any member.

## Onboarding, opt-out and sweep (round 2)

- **URL -> brief**: `PATCH /api/ads/growth {action:"site", url}` upserts the workspace's `BrandProfile` for that domain.
  - A read under 30 days old with content is reused as-is. Otherwise `ensureBrandRefresh` queues the existing engine job `brand_refresh` (an AdJob row: no HTTP between web and engine, and no credits).
  - `proposeBrief()` (`onboarding.ts`, pure) turns the profile into a proposal. Each item carries its source URL, and model summaries (offer, buyer) are marked "our guess".
  - It also proposes ZIPs, hours and service area when facts mention them, and lists what's missing.
  - The owner confirms one offer, who it's for, the success definition, service area/ZIPs, hours, weekly capacity (0 = hand everything over) and which facts to keep. Quiet hours and the daily cap stay on the auto-reply policy.
- **Connect**: the per-workspace URL plus copy-paste steps for an Elementor webhook, Zapier/email parser, a plain HTML form and a `fetch` snippet (`installSnippets()`). Elementor's visitor IP and user agent are dropped on ingest.
- **Test inquiry**: `{action:"test_inquiry"}` creates a labelled `mode: test` inquiry from the brief and runs it through the same pipeline, synchronously.
  - With no standing policy, its draft lands in Needs your approval.
  - Test inquiries are never sent for real; approving one marks it `test`.
- **Milestones** (`GrowthService`): `briefConfirmedAt`, `firstTestActionAt`, `firstLiveActionAt` and `firstVerifiedResultAt` (first write wins).
  - Signup = the owner's `User.createdAt`.
  - `milestoneMinutes()` gives the minutes to each one and `firstActionWithin30`.
- **Opt-out**: every live reply gets a footer link and `List-Unsubscribe` / `List-Unsubscribe-Post` (RFC 8058) headers.
  - The link is `/api/ads/inbound/opt-out?t=<oppId>.<hmac>`. GET shows a confirm button; POST opts out (mail-app one-click included).
  - Opting out marks every inquiry from that address in the workspace `opted_out` and denies their open replies. The gate then denies future replies as `suppressed`.
  - No signing secret means nothing goes out for real.
- **Engine sweep** (`engine/src/jobs/owner-growth-sweep.ts`, every 60 s): runs `sweepOwnerGrowth()` on opportunities saved 2 min to 48 h ago that have no attempt, and on attempts stuck in `drafted`.
  - It skips paused workspaces and never overlaps itself.
  - It is idempotent through the unique attempt key and the pre-send claim.
  - It drafts with the engine's Codex provider, reads `sys_inquiry_reply` and the same secret order as the web app (`GROWTH_INBOUND_SECRET`, then `LIFECYCLE_EMAIL_SECRET`), and sends over the engine's SMTP.

## Remaining
1. Provider-verified results (Jobber invoice paid, Stripe Invoicing) that set `outcomeEvidence = provider` and `firstVerifiedResultAt`. Delivery confirmation (`confirmed`).
2. Mirror Meta leads (`MetaLead`) and Jobber requests into `GrowthOpportunity`. Add a per-channel coverage card.
3. A signup -> `/ads/growth` entry point for service-business signups. Add the weekly digest and monthly summary.
4. **Deploy**: additive `prisma db push`, regenerate engine/kly clients, ship web and engine together. Use the same secret on web and engine. Turn on `sys_inquiry_reply` only after a canary on one friend workspace.
