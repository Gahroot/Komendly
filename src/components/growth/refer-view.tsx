import { Check, Clock, Gift, Star } from "lucide-react";
import { FREE_TRIAL_ADS } from "@/lib/ads/bonus-access";
import {
  FREE_MONTH_AFTER, MONTHLY_REWARD_CAP, REFERRED_TRIAL_STATIC, REFERRER_REWARD_CREDITS, REWARD_EXPIRY_DAYS,
  type FreeMonthState, type ReferralCreditView, type ReferralFriendView,
} from "@/lib/ads/referrals";
import { cn } from "@/lib/utils";
import { GrowthHeader } from "./growth-header";
import { ClaimFreeMonthButton, ReferShare } from "./refer-share";

/** "Give 10": the friend's free pack goes from FREE_TRIAL_ADS (10) to REFERRED_TRIAL_STATIC (20). */
export const REFER_GIVE = REFERRED_TRIAL_STATIC - FREE_TRIAL_ADS;

export const REFER_STEPS = [
  { title: "Send your link", body: "Copy your link and send it to a business owner you know." },
  { title: "They make their free ads", body: `They get ${REFERRED_TRIAL_STATIC} free ads for their website, instead of the usual ${FREE_TRIAL_ADS}.` },
  { title: `You get ${REFERRER_REWARD_CREDITS} ad credits`, body: `When their free ads are done. 1 credit makes 1 ad, and credits last ${REWARD_EXPIRY_DAYS} days.` },
] as const;

export const REFER_SMALL_PRINT = [
  "A friend counts once their free ads are done.",
  `Credits expire ${REWARD_EXPIRY_DAYS} days after you earn them.`,
  `Rewards count for up to ${MONTHLY_REWARD_CAP} friends a month.`,
  "Your own sign-ups don't count. That includes your company email domain, device or network.",
] as const;

const STATUS: Record<ReferralFriendView["status"], { label: string; cls: string }> = {
  signed_up: { label: "Joined", cls: "border-border text-muted-foreground" },
  trial_done: { label: "Free ads done", cls: "border-sky-400/40 bg-sky-400/10 text-sky-200" },
  rewarded: { label: `+${REFERRER_REWARD_CREDITS} credits`, cls: "border-[var(--studio-gold)]/50 bg-[var(--studio-gold)]/15 text-[var(--studio-gold)]" },
};

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });

/** The three numbers, only from what the page already has. Never an invented count. */
export function referNumbers(friends: readonly ReferralFriendView[], credits: readonly ReferralCreditView[]) {
  return {
    joined: friends.length,
    finished: friends.filter((f) => f.status !== "signed_up").length,
    earned: credits.reduce((t, c) => t + c.credits, 0),
  };
}

export interface ReferViewProps {
  link: string;
  friends: readonly ReferralFriendView[];
  credits: readonly ReferralCreditView[];
  rewardedCount: number;
  freeMonth: FreeMonthState;
  /** e.g. "$49", from the Starter plan. */
  starterPrice: string;
}

/** /ads/refer: your link first, then 3 steps, then what has happened so far. */
export function ReferView({ link, friends, credits, rewardedCount, freeMonth, starterPrice }: ReferViewProps) {
  const n = referNumbers(friends, credits);
  const toward = Math.min(rewardedCount, FREE_MONTH_AFTER);
  const stat = (value: number, label: string) => (
    <div className="rounded-2xl border border-border p-3 text-center sm:p-4">
      <p className="text-3xl font-semibold tabular-nums">{value}</p>
      <p className="mt-1 text-xs leading-tight text-muted-foreground sm:text-sm">{label}</p>
    </div>
  );
  return (
    <main className="mx-auto max-w-2xl space-y-6 px-4 py-8 sm:px-6 sm:py-10">
      <GrowthHeader
        ozzy="/brand/ozzy-classic-love.png"
        kicker={`Give ${REFER_GIVE}, get ${REFERRER_REWARD_CREDITS}`}
        title={`Give ${REFER_GIVE} more free ads. Get ${REFERRER_REWARD_CREDITS} ad credits.`}
        lead={`Send your link to a business owner you know. Their free pack grows from ${FREE_TRIAL_ADS} ads to ${REFERRED_TRIAL_STATIC}. You get ${REFERRER_REWARD_CREDITS} ad credits once their free ads are done.`}
      />

      <section className="studio-frame rounded-3xl p-5 sm:p-6" aria-label="Your link">
        <ReferShare link={link} />
      </section>

      <section className="glass rounded-3xl p-5 sm:p-6" aria-labelledby="how-title">
        <h2 id="how-title" className="text-lg font-semibold">How it works</h2>
        <ol className="mt-4 space-y-4">
          {REFER_STEPS.map((s, i) => (
            <li key={s.title} className="flex gap-3">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[var(--studio-gold)]/20 text-sm font-semibold text-[var(--studio-gold)]" aria-hidden>{i + 1}</span>
              <div className="min-w-0">
                <p className="font-medium">{s.title}</p>
                <p className="mt-0.5 text-sm text-muted-foreground">{s.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="glass rounded-3xl p-5 sm:p-6" aria-labelledby="results-title">
        <h2 id="results-title" className="text-lg font-semibold">What has happened so far</h2>
        {friends.length === 0 ? (
          <p data-empty="refer" className="mt-3 rounded-2xl border border-dashed border-border p-5 text-center text-sm text-muted-foreground">Nothing yet. When a friend joins with your link, they show up here.</p>
        ) : (
          <>
            <div className="mt-4 grid grid-cols-3 gap-2 sm:gap-3">
              {stat(n.joined, n.joined === 1 ? "friend joined" : "friends joined")}
              {stat(n.finished, "finished their free ads")}
              {stat(n.earned, "ad credits earned")}
            </div>
            <ul className="mt-4 divide-y divide-border">
              {friends.map((f) => (
                <li key={f.id} className="flex min-h-12 items-center gap-3 py-2">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-white/[0.06] text-sm font-semibold" aria-hidden>{f.name.charAt(0)}</span>
                  <div className="min-w-0 flex-1"><p className="truncate font-medium">{f.name}</p><p className="text-xs text-muted-foreground">Joined {day(f.createdAt)}</p></div>
                  <span className={cn("shrink-0 rounded-full border px-2.5 py-1 text-xs font-medium", STATUS[f.status].cls)}>{STATUS[f.status].label}</span>
                </li>
              ))}
            </ul>
            {credits.length > 0 && (
              <ul className="mt-4 space-y-2" aria-label="Credits you earned">
                {credits.map((c) => (
                  <li key={c.earnedAt} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl border border-border px-3 py-2.5 text-sm">
                    <span className="flex items-center gap-2"><Gift className="size-4 text-[var(--studio-gold)]" aria-hidden />+{c.credits} credits on {day(c.earnedAt)}</span>
                    <span className={cn("flex items-center gap-1 text-xs", c.expired ? "text-muted-foreground line-through" : "text-[var(--studio-gold)]")}><Clock className="size-3.5" aria-hidden />{c.expired ? "expired" : "expires"} {day(c.expiresAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>

      {freeMonth !== "subscribed" && (
        <section className="glass rounded-3xl p-5 sm:p-6" aria-labelledby="month-title" data-free-month={freeMonth}>
          <h2 id="month-title" className="text-lg font-semibold">
            {freeMonth === "claimed" ? "Free month claimed. Thank you!" : `${toward} of ${FREE_MONTH_AFTER} friends toward a free month of Starter`}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {freeMonth === "available" ? "You did it. Claim your month: 20 credits, every size, animated ads."
              : freeMonth === "claimed" ? `Keep sharing: every friend still earns you ${REFERRER_REWARD_CREDITS} credits.`
              : "A friend counts once their free ads are done."}
          </p>
          {freeMonth === "locked" && (
            <ol className="mt-4 grid grid-cols-3 gap-2 sm:gap-3">
              {Array.from({ length: FREE_MONTH_AFTER }, (_, i) => {
                const done = i < toward;
                return (
                  <li key={i} className={cn("flex h-16 flex-col items-center justify-center gap-1 rounded-2xl border text-xs font-medium", done ? "border-[var(--studio-gold)]/60 bg-[var(--studio-gold)]/15 text-[var(--studio-gold)]" : "border-dashed border-border text-muted-foreground")}>
                    <Star className={cn("size-5", done && "fill-current")} aria-hidden />
                    Friend {i + 1}
                  </li>
                );
              })}
            </ol>
          )}
          {freeMonth === "available" && (
            <div className="mt-4 space-y-2">
              <ClaimFreeMonthButton />
              <p className="text-xs text-muted-foreground">Needs a card. It renews at {starterPrice}/month until you cancel.</p>
            </div>
          )}
          {freeMonth === "locked" && <p className="mt-3 text-xs text-muted-foreground">{FREE_MONTH_AFTER} rewarded friends earn a free month of Starter. It needs a card. It renews at {starterPrice}/month until you cancel.</p>}
        </section>
      )}

      <details className="rounded-3xl border border-border p-5 text-sm sm:p-6">
        <summary className="flex min-h-11 cursor-pointer items-center gap-2 font-medium"><Check className="size-4 text-[var(--studio-gold)]" aria-hidden />The small print</summary>
        <ul className="mt-3 space-y-2 text-muted-foreground">
          {REFER_SMALL_PRINT.map((r) => <li key={r}>{r}</li>)}
        </ul>
      </details>
    </main>
  );
}
