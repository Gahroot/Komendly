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

## Batch 2: useful replies, verified results, one inbox, monthly proof

- **Reply quality** (`draft.ts`): every first reply, even a handoff, is a useful holding reply. It restates their request, asks 1-2 diagnostic questions they haven't answered (address/ZIP, size, timing), says what happens next, and offers the brief's booking link / `phone` only if set. It never states a price or a slot. `draftProblems()` rejects model drafts that talk about "review", ask nothing, or are signed as a workspace; the deterministic `holdingReply()` is used instead (and waits for the owner). The sign-off is the brief's business name, then the site's brand name, then a non-auto workspace name, then the owner's name (`pipeline.businessName`). Price asks and Jobber requests are rule handoffs.
- **Records** (additive): `GrowthConnection` (Stripe restricted key sealed with `ADS_TOKEN_KEY`, status, freshness), `GrowthPayment` (unique per workspace + provider + payment id; refunds per refund id; currency; `link` reference|association), `GrowthOpportunity.outcomeLink`, `GrowthService.digestOptIn` / `digestSentAt`.
- **Stripe** (`stripe-read.ts`): owners paste a restricted key with Read on Invoices, Checkout Sessions, Charges and Refunds (full `sk_` keys are refused). Hourly cron `/api/cron/owner-growth` pulls paid invoices, one-off paid checkouts and refunds. The repo has no Stripe Connect OAuth, so this is the least-privilege path. Explicit link: invoice/checkout metadata `komendly_ref` (or `client_reference_id`) = the inquiry id.
- **Jobber**: the existing webhook route also runs `ingestJobberEvent`: `REQUEST_CREATE` -> inquiry (source `jobber`), `INVOICE_CREATE/UPDATE` with `paymentsTotal > 0` -> verified payment (partial payments update the same record; reference = the job's request id). Needs the app's request/client/invoice read scopes and those webhook topics in Jobber's Developer Center; GraphQL field names are unverified against a tester account.
- **Meta lead ads**: the leadgen webhook mirrors each stored `MetaLead` into `GrowthOpportunity` (source `meta_lead`, no second owner alert); the hourly cron catches up the last 7 days.
- **Evidence**: verified = provider payment; reference-linked vs association (same email, inquiry first, within 180 days) are shown separately and associations are never counted as Ozzy's. Owner-entered and pipeline (by stage with aging) are separate. Test mode never counts.
- **Owner view**: "This month with Ozzy" (`summary.ts`: verified cash, owner-entered, pipeline aging, handled, approvals pending, costs, blocked/stale sources, next action; silent month = one line) and "Where Ozzy is listening" (coverage per channel + Stripe connect + weekly email opt-in).
- **Weekly digest**: opt-in by the owner; flag `sys_growth_digest` (EMERGENCY_FLAGS, default off); claim-before-send on `digestSentAt`.
- **Entry point**: public `/grow` -> `/ads/signup?next=/ads/growth`.

## Batch 3: provider adapters (owners keep their tools)

- **Contract** (`src/lib/owner-growth/providers/contract.ts`, pure TS + zod): each provider declares `capabilities` (lead, booking, quote, invoice, payment, customer), `authKinds` (oauth | api_key | webhook_secret), `delivery`, and `normalize` functions that return `NormalizedEvent`s: an opportunity (`NormalizedOpportunity`), a payment (`PaymentInput` -> `GrowthPayment`), a refund, or a `StageUpdate` (booking/quote). `nextStage()` never regresses a won/lost opportunity; within a booking the later event wins.
- **Registry** (`providers/registry.ts`): web form, Meta lead ads, Jobber, Stripe (`providers/existing.ts`, wrapping the existing functions: no behaviour change), Cal.com, QuickBooks. The coverage card ("Where Ozzy is listening") and the summary's "payment source connected" check read it.
- **Cal.com** (`providers/calcom.ts`): the owner pastes an API key (sealed with `ADS_TOKEN_KEY`; we call `GET /v2/me` and register the webhook via `POST /v2/webhooks` with a generated secret) or gets a webhook URL + generated secret to paste in Cal.com. URL: `/api/integrations/calcom/webhook/<workspaceId>`; signature `X-Cal-Signature-256` = hex HMAC-SHA256 of the raw body. BOOKING_CREATED/RESCHEDULED -> booked, CANCELLED/REJECTED -> cancelled, MEETING_ENDED -> held, BOOKING_NO_SHOW_UPDATED / AFTER_GUESTS_CAL_VIDEO_NO_SHOW -> no_show. Linked by attendee email (newest inquiry, same mode) or a new inquiry with source `calcom` (no auto-reply). `cal_` (non-live) keys = test.
- **QuickBooks Online** (`providers/quickbooks.ts`): OAuth 2.0, scope `com.intuit.quickbooks.accounting` (we only read). Routes `/api/integrations/quickbooks/{authorize,callback,webhook}`. Webhook `intuit-signature` = base64 HMAC-SHA256 with the verifier token; both legacy `eventNotifications` and CloudEvents bodies; work runs in `after()` (3 s budget). Hourly CDC poll in `/api/cron/owner-growth` is the fallback. Payment -> `GrowthPayment` (`kind qbo_payment`): reference (verified) when it paid an invoice whose email matches an inquiry AND the invoice was created after it; otherwise the usual same-email association. Void/delete reverses the whole payment (refund id `void:<id>`); RefundReceipt is matched to the customer's latest payment. Estimate -> `quoted` (Rejected -> lost). `INTUIT_ENV=sandbox` connections are `mode: test`.
- **Owner-confirmed payment**: `recordOwnerOutcome` accepts `outcome: "paid"` with amount, date and optional note / file reference / bank record (wire reference, last 4). Stored in `GrowthOpportunity.outcomeProof` (`type` owner_entered | bank_record); always `outcomeEvidence: owner` (never verified). Bank records are counted separately (`ownerBankRecord`) so a later bank-feed adapter can upgrade them by matching amount + date + reference.

## Remaining
1. Delivery confirmation (`confirmed`). Verify Jobber request/invoice fields and scopes with a tester account. Jobber amounts assume USD.
2. GrowthOpportunity copies Meta lead contact details: align with MetaLead retention.
3. **Deploy**: additive `prisma db push`, regenerate engine/kly clients, ship web and engine together. Use the same secret on web and engine. Turn on `sys_inquiry_reply` only after a canary on one friend workspace.
