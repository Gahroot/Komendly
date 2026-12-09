# Kly experiment: one-tap gift claim (`landing` arm)

Status: built, not deployed (9 Dec 2026). Owner of the decision: exec coordinator. Code: `src/lib/kly/landing-experiment.ts`,
`src/lib/kly/landing-server.ts`, `src/app/api/outbound/one-tap/route.ts`, `src/app/gift/[token]/page.tsx`, `kly/src/arms.ts`
(`landingArmId`, seeds), `kly/src/sender.ts` (`copyArms` stamps it).

## Why this stage (prod, last 30 days)

| Stage | Number | Read |
|---|---|---|
| Sends → click | 7191 sends to 4135 leads → 100 clicking leads (1.4% of sends, 2.4% of leads) | weak, but it's the stage past rewrites already worked on |
| Click → gift page viewed | 100 → 100 (`AdsGift.viewedAt`) | fine |
| Gift viewed → signup | 100 → **2** signups, 1 gift claimed | **the leak: 98% of the people who asked for the gift leave** |
| Signup → paid | 2 → 1 | too small to judge |

The people who click already raised their hand for the free ads. The page then sends them to a sign-up form (email + password,
then the run). Hormozi on the bottom of the value equation (*$100M Offers*, "Value Offer: The Value Equation", "Get The
Bottom To Zero"): "The best companies in the world focus all their attention on the bottom side of the equation. Making things
immediate, seamless, and effortless." and (#4 "Effort & Sacrifice"): "In an ideal world, a prospect would want to simply
'say yes' and have their dream outcome happen with no more effort on their behalf." On lead magnets (*$100M Leads*, "Step 5:
Make it easy for them to consume"): "You can see 2x, 3x, and even 4x+ increases in take rates and consumption simply by
making it easier to consume." And "Step 7: Make it easy for them to tell you they want more": "Good CTAs have clear, simple,
and direct language."

## Hypothesis

Replacing the gift page's "Get my free ads" link (→ sign-up form with password) with one button, "Yes, make my N free ads",
that creates the account on the inbox we emailed (proven by the claim-link cookie), verifies it, signs them in and starts
their free pack, at least doubles click → signup without hurting paid conversion.

## Change

- **control** (current version): unchanged gift page and CTA → `/ads/signup?next=/ads/start?...`.
- **one-tap**: same page; the CTA is a POST form to `/api/outbound/one-tap`. It acts only when the `kmd_kly` cookie equals
  this lead's claim token (they came through the email link) and no account exists on that email; it creates the user
  (random password; "Forgot password" or the 30-day session gets them back), links the Kly lead, claims the gift, marks the
  email verified (same `sameInbox` rule the normal sign-up already uses), records `signed_up` with `via: kly_one_tap`, and
  redirects to `/ads/start`. Any other case (forwarded link, existing account, rate limit, error) falls back to the control
  path. POST-only, so link scanners can't create accounts. The button states the email (masked), "no form, no password, no
  card" and the Terms/Privacy line.

Emails, send caps, suppression, domains, mailboxes and prices are unchanged.

## Eligible population

Non-system Kly leads (`OutboundLead.system = false`) whose **first** sequence email is sent after deploy. Leads already
contacted keep no `landing` arm and see control (they're excluded from the analysis). Visitors who already have an account see
"Log in" in both arms.

## Assignment

Stable 50/50 by lead id: FNV-1a of `landing-v1:<leadId>` mod 2 (`landingArmFor`). Kly stamps the matching `KlyArm`
(dimension `landing`, keys `control` / `one-tap`, seeded by `ensureSeeds`) into `OutboundLead.armIds` in `copyArms` at the
first send, so follow-ups and the gift page read the same arm. `landing` is **not** a bandit dimension: never sampled,
promoted or retired automatically. `refreshArmStats` fills `sends / clicks / replies / positiveReplies / signups / paid` per
arm as for every arm. To stop: set both `landing` arms to `retired` (new leads then get no arm = control).

## Outcomes

- **Primary:** signup per lead sent (`KlyArm.signups / KlyArm.sends`) and paid per lead sent (`KlyArm.paid / sends`).
  Secondary: signup per clicking lead (the stage the change targets).
- **Leading indicators:** click rate (`clicks / sends`; should be equal across arms since the email is identical, a
  sanity check on assignment) and positive reply rate (`positiveReplies / sends`, now human-only, see below).
- Readout SQL:
  `select key, sends, clicks, signups, paid, "positiveReplies" from "KlyArm" where dimension='landing';`

## Guardrails (stop one-tap early if any trips)

- Bounce rate per arm stays under 2% of sends, complaints 0 per arm above the control rate (both use existing mailbox
  auto-pause rules; the email doesn't change, so a gap means an assignment bug).
- Unsubscribes/stop replies per arm (`OutboundLead.status = 'unsubscribed'`) within 1 percentage point of control.
- One-tap accounts that never open the app (no `trial_started` within 24 h) above 80% → review (accounts nobody wanted).
- Any support/complaint reply about "an account I didn't create" → stop immediately.

## Duration and minimum sample

At the current ~140 first-touch leads/day and ~2.4% lead click rate, each arm gets ~1.7 clicking leads/day. Minimum: **60
clicking leads per arm** (~2,500 eligible leads per arm, about 5 weeks), and at least 14 days for weekday mix. Hard stop at 8
weeks. With a 2% control signup rate per click, 60 clickers per arm can only detect a large lift (≈5×); that is the bet:
anything smaller isn't worth the extra code path.

## Decision rule (pre-declared)

At the minimum sample, compute signups per clicking lead in each arm:

1. **Ship one-tap** (make it the only path, retire `control`) if one-tap has ≥ 3× control's signups per clicker **and** at
   least 6 signups, and no guardrail tripped, and paid per lead is not lower than control's (ties count as not lower).
2. **Keep control** (retire `one-tap`) if one-tap has ≤ control's signups per clicker, or any hard guardrail tripped.
3. Otherwise (between 1× and 3×) extend to the 8-week hard stop and apply the same rule; still undecided at 8 weeks →
   keep control (the simpler path) and log the result.

Paid stays the tiebreaker: if one-tap wins on signups but has 0 paid while control has ≥ 2 paid, keep running to 8 weeks
before shipping.

## Measurement fix shipped alongside (needed to read positive replies)

Kly's inbound `email_replied` rows counted autoresponders, helpdesk tickets and "verify you are human" challenges as replies
(30 days: 25 rows, 15 automated). Now `classifyInbound` flags them (`automatedReason`), Kly stores them with
`props.auto = true` and never sets `repliedAt` (so `KlyDaily.replies/positive` and `KlyArm.replies/positiveReplies` stay
human-only), the exec `replies30d` count and `/admin/ads/inbox` exclude them. Backfill: `npx tsx
scripts/kly-flag-auto-replies.ts --days 90` (dry run; add `--apply` to write).
