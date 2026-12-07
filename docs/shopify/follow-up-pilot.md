# Ozzy Shopify pilot: provider checks

**Status:** Not enabled. Do not release broader app scopes, change a production store, or contact buyers to test this pilot.

## Confirmed on Komendly Test Store

- `komendly-test-store.myshopify.com` is listed as a development store in the Komendly organization. The installed app's Admin API also reports `shop.plan.partnerDevelopment: true`.
- On API `2026-10`, `currentAppInstallation.accessScopes` returns only `read_products`. Read-only probes returned `ACCESS_DENIED` for both `orders` and `abandonedCheckouts`. `webhookSubscriptions` returned no **shop-scoped** registrations; it does not list app-wide TOML registrations.
- A separate **Ozzy Follow-up Pilot** app is previewing on that development store. The pilot has `read_products` and `read_orders`; the original app's installation still has only `read_products`. No release was created.
- Created exactly one tagged test order (`ozzy-followup-test`) with no customer/contact, no inventory updates, no notifications, and only a synthetic manual payment. Shopify returned an exact tagged count of one. The pilot temporarily had `write_orders` to seed the fixture; the grant is now removed. Do not create another copy if the read query fails.
- Reading the tagged Order object still returns `ACCESS_DENIED` for protected customer data. Empty `orders` and `abandonedCheckouts` queries succeeded before the fixture existed; that did not establish record access. On the [Komendly Dev Dashboard](https://dev.shopify.com/dashboard/248724266), open **Ozzy Follow-up Pilot → Settings → Access requests → Protected customer data → Manage**. Request only **Customer data** for the synthetic pilot, with no identity fields, and complete the data-protection details without claiming controls that aren't in place. [Shopify’s development-only process](https://shopify.dev/docs/apps/launch/protected-customer-data#request-access-to-protected-customer-data) doesn't require submitting for review. After saving, re-run the tagged status probe.
- Shopify's [order count API](https://shopify.dev/docs/api/admin-graphql/2026-10/queries/ordersCount) reported exact counts for the synthetic tag/source identifier: **1** tagged order, **1** paid test order, and **0** non-test orders. This confirms the synthetic payment state in aggregate, not order-level permission, an event-to-order match, or real revenue.
- No contact info was read, no customer message was sent, and the production app was not changed. Actual checkout entries, deliveries, replies and refund data remain unverified.

## Next checks in an isolated preview

1. Use a development-store-only app preview or a separate development app, and verify its destination is isolated from the production app and database. Do not deploy the app to add pilot scopes. [Shopify: Test apps locally](https://shopify.dev/docs/apps/build/cli-for-apps/test-apps-locally).
2. Start with `read_orders` in addition to the existing `read_products` grant. Verify that the store user can manage abandoned checkouts and that the intended order and checkout fields are available. Check [protected customer data requirements](https://shopify.dev/docs/apps/launch/protected-customer-data) before requesting any protected fields. Keep raw contact details out of Komendly if the approved sender can resolve an opaque reference. [Shopify: `abandonedCheckouts`](https://shopify.dev/docs/api/admin-graphql/2026-10/queries/abandonedCheckouts).
3. Capture fresh, labeled test evidence for an eligible abandoned checkout, a paid order for the selected refill product, then a matched purchase or refund. For repeat-sale eligibility require explicit channel consent, product match and the approved delay. Do not infer payment from delivery or infer attribution from time proximity.
4. Verify exactly one sender path with a team-owned recipient. If using an existing sender, establish how to tell it already acted, how to obtain acceptance/delivery/reply evidence, and how opt-outs are reflected before dispatch. A Shopify Flow trigger alone only requests a workflow run; it is not delivery proof. [Shopify: Flow triggers](https://shopify.dev/docs/apps/build/flow/triggers).
5. Record both activation paths: a scheduled or accepted action against a pending eligible test opportunity, and an empty queue with a labeled simulation and active listening. Record elapsed and active-owner time independently. Then sign out and exercise fresh work, duplicate events, restart, payment/reply/opt-out, pause, access loss, cancellation and uncertainty. Do not enable live sending without evidence that the sender and queue meet these checks.

## Local verification

Run `./node_modules/.bin/vitest run src/lib/follow-up src/lib/shopify/__tests__` from the Komendly root. The live dispatch tests still use an in-memory queue fixture and have no provider adapter.

The owner-only preview at `/ads/app/follow-up` is off by default (`FOLLOW_UP_PREVIEW_ENABLED=1` enables it in an isolated environment). It saves an approved offer and example rule, runs scenario checks, records test-only activity, and hands off to Ad Packs or Studio with the saved offer. The optional background scenario uses the real `AdJob` queue; a worker reads the current preview revision and skips changed or paused work. The handler does not import a sender or call Shopify. Do not enter buyer details. There are no database schema changes.

For a local sign-out drill, use a disposable PostgreSQL instance at `127.0.0.1:54539` initialized from the checked-in schema, with a local owner account and no external service credentials. Enqueue **Try a background test (30 seconds)**, sign out and invoke `engine/scripts/verify-follow-up-preview.ts` with both database URLs pointing to `postgresql://ozzy_preview@127.0.0.1:54539/postgres`. The script claims only preview jobs, checks for zero active sessions, executes the same handler as the engine, and checks replay suppression. Sign back in and look for **Background test completed**. It does not use the production worker process or verify live checkout or messaging.

Use `./node_modules/.bin/tsx scripts/shopify-follow-up-preflight.ts --fixture` with the authorized pilot token injected via the environment to check for one readable paid test fixture. It checks the development-store flag and scopes before reading explicitly tagged status fields. A passing fixture isn't evidence of delivery or verified revenue.

### Provider-backed checkout stop drill

In the isolated preview workspace linked to `komendly-test-store.myshopify.com`, approve a checkout rule and select **Check Shopify test payment (30 seconds)**. It is only available for this development store and does not send to anyone. The same engine handler rechecks the current rule and connection, queries only the tagged test fixture, and records **Follow-up stopped: Shopify confirmed the test payment** when the precise test counts match. If the provider is offline, counts are ambiguous, access is lost, or the pilot is not configured, the test is held; it never treats an unknown result as eligible. The original paid/opt-out examples remain simulations.

To reproduce with the authenticated CLI and no token exchange, use the local harness with `--shopify-payment` and both `OZZY_PILOT_SHOPIFY_CLI` and `OZZY_PILOT_SHOPIFY_PROJECT` set to the installed CLI and separate pilot project paths. For the normal engine runner in an isolated development environment only, enable `FOLLOW_UP_SHOPIFY_PILOT_ENABLED=1` and inject the development app's read-only `FOLLOW_UP_SHOPIFY_PILOT_TOKEN` through its secret store. Neither path reads the Order object, accesses customer fields, or contacts a recipient. The synthetic record already being paid tests the fresh execution check; it does not prove the ingestion or matching of a fresh buyer checkout.

The read-only Shopify CLI scope query is:

```graphql
query FollowUpPreflight {
  currentAppInstallation { accessScopes { handle } }
  shop { plan { partnerDevelopment } }
}
```

## Owner walkthrough and Refero references

1. **Product:** paste a product link or try the built-in example. The preview uses the product URL to prefill a suggested title and draft; it does not scrape the store or fetch buyer data.
2. **Review:** read the audience, timing, stop conditions and example message before approving. Extra fields are behind **Edit rule**. [Calendly’s template-to-approval flow](https://refero.design/flows/14031) informed the editable defaults and the review summary. [Kit’s automation flow](https://refero.design/flows/2286) informed the trigger, delay, and follow-up summary and visible pause control.
3. **Test:** run the suggested test in one click. Other scenarios open on demand. [Kit’s quick-start page](https://refero.design/pages/45675e20-7cd5-4089-b1f1-ea15c5a880e3) and [Dropbox’s onboarding flow](https://refero.design/flows/13021) informed the current-step layout and optional secondary content. [Visitors’ provider step](https://refero.design/pages/a130ea84-8894-4b11-a574-56baf4948421) informed the Shopify status panel.
4. **Results:** read the latest result above the activity list. Expand a row for timestamp and source. [PayPal’s activity layout](https://refero.design/pages/4809168d-17af-4644-8bed-f1e85247ca60) informed the single-line result labels and separate status/details. [Rox’s outreach review](https://refero.design/pages/9f34568f-cd08-45fe-82e5-f137ae6d5424) informed keeping the message preview separate from its editor.
5. **Create:** use the saved product in Ad Packs or Studio. These links carry the offer context; the preview does not claim to generate, publish, or attribute a creative.

On the disposable database, run the same local harness with `--watch` in place of the one-shot argument to try background tests without operator intervention. The test page polls while a test is queued and resumes showing the persisted result on return. The watcher does not load production credentials or process general engine jobs.

## Live mode (2026-12-07)

Code: `src/lib/follow-up/live.ts` (contract), `src/lib/shopify/follow-up-source.ts` (read-only Admin API),
`engine/src/jobs/follow-up-live.ts` (5-min sync + action dispatch), `src/lib/follow-up/live-server.ts` + `live-panel.tsx`
(owner view), `src/app/api/follow-up/opt-out` (public signed opt-out), `src/lib/ads/attribution.ts` (UTM tags).

- Scopes: `read_orders,read_customers` (+ protected customer data incl. Email). Token: client-credentials grant
  (`FOLLOW_UP_SHOPIFY_CLIENT_ID/SECRET`, same-org dev stores only). Real merchants need the released app to carry these
  scopes and Shopify's protected-data approval.
- Kill switch: AdsFeatureFlag `sys_follow_up` (in EMERGENCY_FLAGS). Per-workspace pause on the owner page.
- Test mode (default): `FOLLOW_UP_RECIPIENT_ALLOWLIST` only; `FOLLOW_UP_SEND_MODE=live` lifts it. Sender:
  `FOLLOW_UP_SMTP_URL` or `SMTP_*`; Reply-To is the owner's own email.
- Stops: paid/ordered since, Shopify consent not SUBSCRIBED, Komendly opt-out, Shopify's own abandonment email SENT/SCHEDULED,
  paused, kill switch, disconnected, plan ended, rule changed. A started-but-unconfirmed send goes to review, never resent.
- Outcomes: `via=komendly_ad` when Shopify's customerJourneySummary shows `utm_source=komendly`; `via=ozzy_follow_up` when
  the same customer ordered within 14 days after a delivered email. Test orders never count.
- Drills: `cd engine && DATABASE_URL=<disposable> tsx scripts/verify-follow-up-live.ts` (scripted provider: duplicates,
  retry/crash, paid, opt-out, existing Shopify email, pause, disconnect, outcomes); `--real-shopify` (read-only sync of
  the dev store); `--watch-live` (local worker, Ethereal capture SMTP only).
