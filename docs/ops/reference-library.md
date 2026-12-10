# Reference library: connect live publisher intake

The engine starts a refresh immediately when `REFLIB_PUBLISHERS` contains one or more operator-approved grants. It repeats every `REFLIB_POLL_MINUTES` minutes (default 30, minimum 1). No user session or per-item upload is needed. `[]` intentionally disables known publishers on the next boot; an unset variable skips publisher processing without modifying the registry. Do not use an unset variable as a takedown. Expiry is enforced on reads even if the engine is down.

## Public discovery starts immediately

The engine fetches a small, fixed set of public publisher collections on boot and every six hours. The default sources are [Grok News](https://grok.com/news), [BUCK Work](https://buck.co/work), [Visionaery Case Studies](https://www.visionaerypro.com/video-production-case-studies), and the [Lemonlight ad portfolio](https://www.lemonlight.com/portfolio/video-type/video-ad/). It checks `robots.txt`, doesn't follow redirects or players, and stores title, credit and canonical link only. These entries appear on the separate Public discovery view and are not verified ads, edit evidence, or premium catalog coverage. To disable, set `REFLIB_PUBLIC_DISCOVERY=0`.

## Activate a source

1. Get a recurring feed from the original publisher and document its scope, expiry, and ability to withdraw items. API access or permission to view public posts does not grant permission to download, analyze, store, or display them in a subscription product. Confirm soundtrack rights separately. Only enable an operation the publisher can and does authorize. Keep agreements and origin access outside the repo.
2. Feed and media use approved HTTPS URLs. The pilot connector expects JSON version 1 from the publisher, and direct MP4/MOV files on the approved media origins. It does not bypass logins, redirects, platform players or access controls. A direct download needs to be at most 128 MiB; longer videos require suitable official files that meet the limit. Metadata-only grants do not count as inspectable references.
3. Run the project’s normal additive schema and coordinated deployments (web + engine + kly). Do not push schema to a live database without a verified recovery point and change approval. The pilot has only been applied to a throwaway database so far.
4. Set `REFLIB_PUBLISHERS` for the **engine**. Use stable grant IDs: an ID identifies one publisher and agreement lineage. Schedule and media processing are rate-bounded; a failed request is retried on a later poll. Publisher `lastSuccessAt` means the manifest was read, not that each item was accepted.
5. Verify a second scheduled refresh independently for both paid and organic items. Check approved source coverage using only ready references with current grants, by niche, not total feed size. On source withdrawal, keep the ID in `withdrawn` until the engine has acknowledged and you have checked that media and notes are gone. For a source-wide takedown disable the grant explicitly and send item withdrawals before removing the manifest if possible; disabling the grant immediately blocks serving but alone does not purge all physical derivatives. Never reuse a withdrawn item ID to republish.

### Configuration example (placeholder only)

```json
[{
  "id": "publisher-pilot",
  "feedUrl": "https://publisher.example/komendly.json",
  "mediaOrigins": ["https://media.publisher.example"],
  "classes": ["paid_ad", "organic_edit"],
  "credit": "Publisher name",
  "basis": "Private agreement reference (not shown to subscribers)",
  "expiresAt": "2027-01-10T00:00:00Z",
  "operations": {
    "discover": true,
    "fetchMedia": true,
    "extractFrames": true,
    "storeFrames": true,
    "displayFrames": true,
    "indexSoundNotes": false,
    "extractAudio": false,
    "storeAudio": false,
    "displayAudio": false,
    "planFromNotes": false
  }
}]
```

The manifest is `{ "version": 1, "items": [...], "withdrawn": [...] }` and each entry contains a publisher-stable `id`, `revision`, original `sourceUrl`, `title`, `contentClass`, `format`, `niche`, `publishedAt`, and optional direct `mediaUrl` and timestamped `moments`. Update `revision` when media or notes change; an exact inspection verifies the fetched bytes against that revision’s digest. Send up to 50 items per manifest, and keep each not-yet-acknowledged new entry available across polls. Each moment support field is defined in `src/lib/reference-library/contracts.ts`. Notes added by the publisher are labeled separately from picture changes measured by FFmpeg. A candidate with no timed technique is not added to premium browse. Playable excerpts are short, separately granted, and expire automatically. Full source videos are not kept.

## Open the pilot

Web: `/dashboard/references`. External agents: connect normally to `/api/mcp` and discover `references_*`. Inspect with `references_inspect` then `references_inspection`. References never spend render credits. Planning uses the existing Codex gateway (`sys_ai_gateway`); no paid fallback is configured. Full workspace and provisioned standalone entitlements share the same server access check. Standalone Stripe billing is opt-in. Use a dedicated recurring `STRIPE_REFERENCE_LIBRARY_PRICE_ID` tagged `product=reference_library`, `STRIPE_REFERENCE_LIBRARY_PORTAL_CONFIGURATION_ID` with end-of-period cancellation and no plan switching, and signed webhook delivery to `/api/stripe/webhooks`. Test Checkout, renewal, cancellation and return before enabling. Do not reuse Ads or testimonials price objects.

## Local evidence and remaining release gates

`cd engine && npm test -- reference-library.test.ts` proves timestamp and input behavior. With a disposable local Postgres database at `postgresql://reference_lab@127.0.0.1:45439/reference_preview` loaded with the schema, add `REFLIB_DB_TEST_URL` with that exact URL to exercise two refreshes, a simulated outage, repeat-safe intake, precise re-inspection of VFR media, authorized audio and withdrawal. This is synthetic media with an injected transport. It does not prove source quality, production network integration or rights for any live source.

The live public network check on the disposable database stored 60 original publisher links, including [Introducing Grok Bot](https://grok.com/news/introducing-grok-bot). A manually bounded official [Big Buck Bunny](https://peach.blender.org/about/) picture-only pilot processed a single 634.633s public file and produced 40 timestamped frames; this is a real licensed reference, not a recurring publisher flow. The local-only uploader processed 14 MP4s from `Downloads/video-edits`, admitted 9 and rejected 5. It did not upload originals or index audio. Those are review clips, not verified publisher coverage. The JPG files are not video references.

Not yet proven: recurring inspectable paid and organic feeds, five real niches, human-reviewed sound interpretation, live Codex plan generation, and transactional Stripe checkout and renewals, a live Codex draft, and all PRD release measures. Treat the current build as a pilot, not a stocked or launched catalog.

The hosted MCP integration suite writes its own test fixtures and is skipped unless explicitly opted in. Set `MCP_DB_TEST_URL`, `DATABASE_URL`, and `POSTGRES_URL_NON_POOLING` to the **same disposable loopback database URL** before running `npx vitest run src/lib/agent-keys/__tests__/mcp.test.ts`. Do not run integration tests using `.env.local` as the database source.

## Production rollout checklist

1. Start from a clean checkout of the reviewed release commit. Generate web, engine and kly Prisma clients. Review the SQL diff against the release parent and check the target for drift using approved read-only access. The first install adds eight reference tables plus indexes and foreign keys; it should not update or delete existing rows. Confirm backups or PITR for the exact production database before seeking separate approval for the schema command. Follow the project’s additive `prisma db push` convention only after those checks and approval; stop on unexpected changes or warnings. Never use `--accept-data-loss`.
2. Roll out web, engine and kly from the same commit, with one engine replica. Public link discovery starts on engine boot. Verify the first and next scheduled cycle against Grok, BUCK and Visionaery, and verify those leads stay separate from inspectable evidence. Leave `REFLIB_PUBLISHERS` unset until production media feed entries are configured; set `[]` explicitly to disable existing media feeds. Use `REFLIB_PUBLIC_DISCOVERY=0` to disable public discovery.
3. In a release verification workspace, check full-plan web and Ozzy access, a fresh authorized external MCP session, a denied workspace, and one exact source range. Test withdrawal and expiry in staging. Run an original plan through the existing Codex gateway; keep subscription-only routing and do not use an API fallback. Count only inspectable media for the five-niche launch requirement.
4. Leave standalone checkout disabled initially. Validate the dedicated recurring test Price and cancellation portal in the **Komendly** Stripe sandbox (a default CLI profile may be signed into another account). Do not reuse another account’s configuration or a live-mode Price for staging. Test successful payment and checkout return, signed webhook replay, a renewal, and cancellation through the paid period before setting the equivalent production-only values. If checkout needs to stop after launch, unset `STRIPE_REFERENCE_LIBRARY_PRICE_ID` to stop new checkout while retaining the portal and webhook for existing buyers.
5. Roll back application services to their prior versions if a smoke check fails. Leave the additive tables in place; do not drop them as part of rollback. If a source causes trouble, turn off the affected ingestion path first and verify the read-side state separately.
