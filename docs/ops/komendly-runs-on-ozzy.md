# Komendly runs on Ozzy (self-proof runbook)

Goal (Master PRD §9, §11 items 7-8): prove the autonomous growth system by running **Komendly's own** growth on it, with real, attributable operating evidence. Nothing here spends money, messages customers, changes prices or touches production code by itself.

## What exists (all additive, no schema change)
| Piece | Where | Records |
|---|---|---|
| Intervention log | `src/lib/ops/qa/owner-intervention.ts` (`recordOwnerIntervention`, `classifyIntervention`), `owner-intervention-server.ts` (admin routes) | `AdsEvent owner_intervention {kind, class: exceptional\|routine, minutes?, note}` |
| growth_action ledger | `src/lib/exec/growth-action.ts`; engine writes one per exec dispatch (`engine/src/exec/coordinate.ts`) | `growth_action` (hypothesis, before-metric, `measureAfter`, revert ref) and, only after the window, `growth_action_outcome` (improved/worse/flat/insufficient/not_executed) |
| Daily scorecard | `src/lib/ops/self/scorecard*.ts`, cron `/api/cron/komendly-scorecard` | `komendly_scorecard` (one per UTC day), `komendly_baseline` (once) |
| Weekly review | `src/lib/ops/self/review*.ts`, cron `/api/cron/komendly-self-review` | `exec_objective` (proposed, needs_owner), `komendly_self_review`, `growth_action`, optionally `komendly_self_ad_proposal` |
| Self mandate | `src/lib/exec/komendly-self.ts`, `scripts/komendly-self-seed.ts` | `komendly_self_mandate` (newest wins) |

Admin actions now logged (via `recordAdminIntervention`): refunds, credit adjustments, workspace suspend, feature-flag and growth-system toggles (`flag_enable` routine / `flag_disable` exceptional), emergency stop/resume, job retry/cancel, abuse actions, inbox "handled" (manual reply), offer-proposal approve/reject, executive approve/redirect, gifts (manual send), outbound actions, partner actions, social settings, Meta account pick. **Exceptional** = the system should have done it, or a recovery/override. **Routine** = planned human work the design asks for (approvals, replies, go-live ON). Unknown kinds count as exceptional. Off-app work (Stripe dashboard refund, manual deploy, DB fix) is invisible unless logged: `npx tsx scripts/log-intervention.ts --kind deploy_marker --note "..." --apply`.

Surfaced on **/admin/ads/ops**: the "Process improvement" card (interventions per week, split exceptional/routine) and the new "Komendly runs on Ozzy: scorecard" card (period vs previous vs recorded baseline, every number labelled measured/estimated/insufficient, retention, unattended cycles, ledger). The Monday exec brief gets one line from the latest scorecard (`selfScorecardLine`).

## Honesty rules (do not weaken)
- Comparisons use **completed Mon-Sun UTC weeks** only. The baseline is the first completed week, recorded once (`--rebaseline` to redo, deliberately).
- Retention shows `n/a` until a subscriber is actually 30/60/90 days old. Nothing is projected.
- An **unattended cycle** = a UTC day with autonomous work (growth_action, exec_dispatch, optimizer action) and **zero** logged interventions. Idle days are not cycles. It only sees *logged* labor. The card says "not yet a claim" below 14 cycles.
- Labor minutes are **estimated** (5 min routine / 15 min exceptional unless the log gives minutes).
- Paid spend uses `ad_spend` events for the whole ad account (labelled estimated; may include non-Komendly campaigns). With authority at $0 it should read 0.
- Before/after in the ledger is an **association over a window**, not proof of cause. No verdict before the window ends; <5 events = insufficient.

## Self-workspace configuration ("AI Consulting" ad account)
`act_838454441892655`, objective **paid signups/purchases** (Meta OUTCOME_SALES / Purchase), never local leads. It is **not** a `MarketingMandate` row: team-ops runs every active mandate as a local lead-gen campaign and would use the wrong objective. Purchase-objective launching inside team-ops is a separate piece of work; until it exists, Ozzy only **proposes** own-ad changes (`komendly_self_ad_proposal`, `executableByCode: false`) and a human launches/edits in Meta after approving.

Two keys, both closed by default; effective cap = `min(founder cap, EXEC_AUTHORITY.metaSpendCents, 1000c)`:
1. Founder record: `npx tsx scripts/komendly-self-seed.ts` (dry) / `--apply` (paused, $0) / `--status active --cap-cents 1000 --by nolan --apply`. A cap above 1000 cents ($10/day) is refused, a malformed or newest-invalid record closes it, `--status stopped` closes it any time.
2. Code authority: `EXEC_AUTHORITY.metaSpendCents` in `src/lib/exec/authority-defaults.ts` ships at **0**. Only the owner edits it (and `AUTHORITY_MATRIX` forbids the executive layer changing spend caps). **This cannot be flipped by running a script.**
The founder said Meta spend is allowed only if really needed; the default is no spend.

## Flip the loops live, one at a time (wait a few days between steps; check /admin/ads/ops each time)
Flags: `/admin/ads/growth` (or `/api/admin/ads/flags`); a missing flag row = OFF.
0. **Deploy first** (web + engine + kly together, per CLAUDE.md). No schema push is needed. Run the deploy marker: `scripts/log-intervention.ts --kind deploy_marker`.
1. `sys_komendly_scorecard` ON. Next 13:10 UTC run writes the scorecard + baseline. Check the card. Read-only; safe.
2. `sys_komendly_self_review` ON (needs `sys_ai_gateway` ON for wording; otherwise deterministic text). Monday 13:40 UTC it proposes <=3 experiments in /admin/ads/executive. You approve/redirect each; nothing runs unapproved.
3. `sys_exec_brief` ON (the Monday brief then carries the scorecard line; it absorbs the revenue/optimizer/ops digests).
4. `ops_agent` ON, still dry (`OPS_AGENT_DRY` unset = dry: decisions recorded, nothing sent). Read a week of `ops_agent_run` rows. Then `railway variables --service engine --set OPS_AGENT_DRY=0` (redeploys) to let it reply/act; back with `=1`.
5. `ops_coder` ON, still dry (`OPS_CODER_DRY` unset/1 writes a `[DRY RUN]` patch only). Go live last: `railway variables --service ops-coder --set OPS_CODER_DRY=0`. Back: `=1`.
6. Own paid ads (only if really needed): seed the mandate active with a cap (<= 1000c), raise `EXEC_AUTHORITY.metaSpendCents` in code + deploy, approve a `komendly_self_ad_proposal`, launch by hand in Meta. Re-run `--status stopped` to close.

**Cannot be flipped by code or by the agents:** `EXEC_AUTHORITY.metaSpendCents` and every `SPEND_AUTHORITY` value (owner edits + deploys), `AUTHORITY_MATRIX`/its fingerprint, `exec_override` events, Railway env vars (`OPS_AGENT_DRY`, `OPS_CODER_DRY`), production deploys, `prisma db push`. Emergency stop (`/admin/ads/ops`) still pauses the sending/posting flags; the two new systems only record/propose, so they are not in `EMERGENCY_FLAGS`.

## Guarantees of the weekly review
At most 3 proposals; each cites one Hormozi framework (core four / lead getters in $100M Leads; value equation in $100M Offers; money models in $100M Money Models) and one measured/estimated constraint from `revenue_snapshot`. Spend 0, reversible, `needs_owner`. A guard rejects (and falls back to deterministic text) any wording that spends, messages customers, changes price/billing or touches code. AI failure or flag off = deterministic proposals.

## Commands
```
set -a; . ./.env.local; set +a
npx tsx scripts/komendly-scorecard.ts [--apply] [--review] [--no-ai]   # look / record
npx tsx scripts/komendly-self-seed.ts [--apply]                        # mandate (paused, $0 by default)
npx tsx scripts/log-intervention.ts --kind <k> --note "<n>" [--minutes N] --apply
npx vitest run src/lib/ops src/lib/exec src/lib/revenue src/lib/ads/scoreboard
```

## Production schema additions
None. Everything is `AdsEvent` rows (new names: `growth_action`, `growth_action_outcome`, `komendly_scorecard`, `komendly_baseline`, `komendly_self_mandate`, `komendly_self_review`, `komendly_self_ad_proposal`; `owner_intervention` gains optional `class`/`minutes`/`via`). New flags are `AdsFeatureFlag` rows created by toggling.
