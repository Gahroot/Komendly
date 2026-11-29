# Cold email rewrite, 2026-11-29

Kly cold email (kly/, ~200 mailboxes, 460 sends on Nov 29). Read-only prod queries on OutboundSend, OutboundLead, KlyArm, AdsEvent, KlyDecision. Nothing was sent or deployed.

## What is being sent

- **Copy lives in** `src/lib/ads/outbound/copy.ts` (seed arms) and `kly/src/arms.ts` (seeding + Thompson sampling, 20% uniform exploration, `KlySettings.explorationPct`). Footer (postal address + `Not for you? Reply "stop" or unsubscribe: <url>`) is added by `buildOutboundEmail`, so no arm can drop it.
- **Live local bodies**: `q-who-does-ads`, `q-more-jobs`, `q-useful-or-not` (since Nov 27 21:41 UTC). Subjects mostly `ozzy wants to draw you an ad`, `want a free ad?`, `quick question`, `from your website`.
- **10 latest step-1 emails** (Nov 29, physical therapists, house cleaners, carpet cleaners, wedding venues, auto repair, nail salons, yoga studios): 395-498 chars, ~45-60 words, one claim link + the unsubscribe link, signed "— Nolan, founder, Komendly". Six of ten were the same `q-more-jobs` text ("Could X take on more jobs this month?"); three were `q-useful-or-not` ("A Facebook ad for X, from your website"). The only personal token is the business name. City and trade never appear. Subjects do not match the body ("ozzy wants to draw you an ad" above a note signed by Nolan).
- 1,355 of 1,466 contacted leads are **on-click** gifts: no ad exists until they open the link, so the email can only promise one.
- Only 10 of 1,466 contacted leads have any stored signal (`qualification.signals`), so the `signalLine` opener almost never fires.

## Numbers (step-1 sends, last 14 days)

| body arm | sends | clicked | human gift views | replies | positive |
|---|---|---|---|---|---|
| q-who-does-ads | 248 | 3 | 3 | 0 | 0 |
| q-more-jobs | 240 | 1 | 1 | 0 | 0 |
| q-useful-or-not | 224 | 2 | 2 | 0 | 0 |
| nolan-no-agency (retired) | 119 | 11 | 1 | 0 | 0 |
| nolan-would-you-run (retired) | 113 | 13 | 0 | 0 | 0 |
| nolan-meta-live (retired) | 105 | 12 | 2 | 2 | 0 |
| hz-* (3 arms, retired) | 252 | 4 | 0 | 0 | 0 |

Format: html-ozzy 874 sends / 35 clicks / 1 human view; plain 494 / 11 / 8. All time: 1,466 leads contacted, 47 clicked, 2 replies (1 not_interested, 1 unsubscribe), 0 signups. Most "clicks" on the html arm are not humans (35 clicks, 1 human view), so the real human response is ~15 gift views in 1,466.

## Likely reasons for zero positive replies

1. **No personalization.** Every email is the same text with the business name swapped in. Nothing shows we know their trade or town, so it reads as a blast.
2. **The value is vague and invisible.** On-click leads get "a Facebook ad, from your website" with no picture and no clear count or outcome. The "10 free ads" offer is buried or missing in two of three arms.
3. **Asks are muddy.** `q-useful-or-not` asks for "a one-word reply ... either way"; `q-who-does-ads` asks "who handles ads" then "reply more". Two asks per email in some arms.
4. **Subject/body mismatch.** Cartoon-wizard subjects over a founder note look like promo mail.
5. **Rewrites changed too fast to learn.** Nolan (Nov 20), hz (Nov 26), q (Nov 27): each got ~250-350 sends before retirement. Rates this low need more volume per arm to tell apart.

## The rewrite (3 new bodies + 1 subject, in `kly/src/arms.ts` `NOV29_COPY`)

Built strictly from the $100M Leads cold outreach chapter (file `mx1zj9a8-100m_leads_by_Alex_Hormozi_Plaintext.md`), and the writing rules in `src/lib/writing-style.ts`. Shape of each: callout (their trade + city) → concrete outcome (Facebook ads from their own website, first 10 free, no card) → one easy ask.

Hormozi lines used:

- L2918-2921: "there are two important factors I emphasize to get strangers to engage: personalization and big fast value. This is important because they don't know us and they don’t trust us." → every variant has both.
- L2923-2926: "To get more leads to engage, we want the message to look like it’s from someone they know... In essence, we want our cold reach out to look like a warm reach out." → first line names their trade and city; signed by Nolan, plain note.
- L2958-2959: "Basically one to three pieces of information we can find that a friend might know about the prospect." → trade, city and business name (the only real facts Kly stores for 99% of leads; no invented website details).
- L2964-2965: "This comes in handy for personal subject lines on emails, the first few messages in chat, or the first few sentences" → new subject `for {niche} in {city}`, and the callout is the first sentence.
- L2976-2978: "make your life easier by “giving away the farm.” We’re not trying to tickle their interest, we’re trying to blow their minds in under thirty seconds." → the free ads are the offer, stated in one line.
- L2992-2993: "to actually giving them as much free service as we could possibly afford. Our take rates 3x’d" → 10 free ads, no card (the existing gift offer), not a call.
- L2999-3000: "the goal is to demonstrate big value as fast as possible." → the link comes in the first or second line.
- L3012: "cold emails rarely more than half a page" → all bodies under 70 words.
- L3823-3825 (CTA): "Tell them exactly what to do next... Reply with “YES.”" and L3828 "Make CTAs quick and easy" → one ask per email: "Reply yes" or "Reply with the one job you want more of."

Hard rules kept: openly from Nolan / Komendly; no stats, results, leads or ROI promised; no guarantee; no "one-click", no claim that Meta posting is automatic ("ready for you to post"); no calls or texts; footer untouched; wording true for on-click and prebuilt gifts ("Open this to see yours").

## Volume split

The allocator has no weights: it is Thompson sampling with 20% uniform exploration (`pickArm`). The q-* arms sit at Beta(~1.3, ~248) (mean ~0.5%); a new arm starts at Beta(1,1). So the new arms will get most of the body (and subject) volume at first (~90%), and the split evens out as they gather sends. The q-* arms stay live as the control. No allocation code was changed.

## How the governor counts

`governorStats` counts `OutboundSend` kind `sequence` since `copyLiveSince` = the `createdAt` of the **oldest non-retired local body arm** (or `KLY_GOVERNOR_RESUME_AFTER`, whichever is later), and positive = any lead with `replyIntent` interested/question replied since then, across all arms. The q-* control arms stay live, so the window still starts Nov 27 21:41 UTC: 830 sends so far, stop at 2,000 (~2.5 days at 460/day, about Dec 1-2). The new arms do **not** get a fresh count. They would only if the q-* arms were retired or the founder sets `KLY_GOVERNOR_RESUME_AFTER`; neither was done. Governor rules unchanged.
