import { OZZY_FILMS_DATE, OZZY_NEW_FILMS_DATE } from "./ozzy-films";

/**
 * "What's new with Ozzy": the public changelog at /changelog (and /changelog/feed.xml).
 *
 * MAINTENANCE: every customer-visible change (product, offers, ad quality, speed, reliability, emails, free tools,
 * pages) gets a bullet here. PREPEND a new entry for today's date (or add to today's entry if it already exists),
 * keep the list newest first, and write each item in Ozzy's voice ("I now...", "Your weekly ads...").
 * Rules: a few short plain-English bullets about what a customer notices; backticks for buttons, plans and page
 * names; no jargon or internal system names; only what has shipped. Never claim one-click Meta publishing or that
 * Ozzy launches ads on Meta for the do-it-yourself plans, never promise leads, sales or ROI, never say email
 * verification is required, no invented results or numbers, no "unlimited".
 * `src/lib/__tests__/changelog.test.ts` checks the order, dates and banned phrases.
 */
export interface ChangelogEntry {
  /** Ship date, ISO `YYYY-MM-DD`. */
  date: string;
  /** Optional short headline for the day. */
  title?: string;
  /** One customer-visible improvement per bullet; backticks highlight buttons, plans and names. */
  items: string[];
  /** Show Ozzy's showcase films (src/lib/ozzy-films.ts) under the bullets. */
  films?: "tour" | "new";
}

/** Newest first. Prepend new entries. */
export const CHANGELOG: ChangelogEntry[] = [
  {
    date: OZZY_NEW_FILMS_DATE,
    title: "Google Ads in the chat, and a workspace for every client",
    items: [
      "Ask me for a Google Search campaign in `Studio`. I write the ad and pick the search phrases, and you approve it. It's created paused in your own Google Ads account, and nothing is spent until you start it. This comes with `Ozzy Ad Department`, `Ozzy Agency` and `Growth Autopilot`.",
      "You can connect, check or switch your Google Ads account without leaving the chat.",
      "Want a different headline, photo or colour on a picture ad? Just ask me in the chat. If you liked the old one better, ask me to put it back.",
      "With `Ozzy Agency`, each client gets their own workspace: their own chats, ads, limits, and Meta and Google accounts. Switch clients from the menu at the top of the sidebar. They all share your plan and credits.",
      "I made three more short films to show you how it works. They're below, and on your `Studio` home page too.",
    ],
    films: "new",
  },
  {
    date: OZZY_FILMS_DATE,
    title: "Your ad department, in one chat",
    items: [
      "You can talk to me about your ads in `Studio` now. Connect your Meta account, ask how your ads are doing, and I answer from your own results. Every number says where it came from.",
      "I remember your business: what you sell, who you want as customers and what you don't do. Open `What Ozzy knows` in a chat to see it, or to make me forget something.",
      "With `Ozzy Ad Department` or `Growth Autopilot`, I can prepare changes to your campaigns. You set the daily and monthly limits, and nothing changes until you tap `Approve`.",
      "On paid plans I check in every week, and you get a plain report before your plan renews.",
      "I made five short films to show you how it works. They're below, and on your `Studio` home page too.",
    ],
    films: "tour",
  },
  {
    date: "2026-11-30",
    title: "Steady on busy days",
    items: [
      "Your video ads and ad packs keep moving even when lots of people are making ads at the same time. I pace the heavy video work so one busy hour can't hold everyone up.",
      "If something gets stuck, I restart myself and get back to work. And if I can't finish reading your website, I stop and tell you, instead of leaving you watching a spinner.",
      "Checkout pages show the plan you picked by name, with its own description, so `Ozzy Agency`, `Ozzy Ad Department` and `Ozzy's AI Marketing Team` each read clearly.",
      "The Cyber Week page fits on phones now. The yearly offer buttons wrap neatly instead of sliding off the screen.",
      "Five more trades got their own ad example pages, and you can follow new examples with the ad examples `RSS` feed.",
    ],
  },
  {
    date: "2026-11-29",
    title: "Cyber Week and new free tools",
    items: [
      "My Black Friday deal now runs all through Cyber Week. It ends Friday 4 December at 11:59pm Pacific time.",
      "New free tools, no sign-up needed: `Ad score` grades your ad and writes one better version, `Competitor ad teardown` shows what a rival's Facebook ads do well and what they miss, and `Meta ads audit` checks how your live Facebook ads stack up.",
      "24 more trades got their own free ads page, so you see examples made for your kind of business.",
      "Checkout always shows the real price you'll pay. If a pack fails partway, I recover it on my own, and my emails never send you to an ad that's been deleted.",
      "I rewrote the site and my emails in shorter, plainer words. Same facts, easier to read.",
    ],
  },
  {
    date: "2026-11-28",
    title: "Your paid ads stay safe",
    items: [
      "Paid for a pack? You'll never open an empty one. If any files have gone missing, I make them again for you.",
      "Ads you've paid for stay put. I no longer tidy away files from paid packs, and downloads try again on their own if the connection hiccups.",
      "Your credits show up as soon as you finish checkout, even when the payment takes a moment to confirm.",
      "Every `$9` unlock bought during the Black Friday deal gets its 7 bonus credits, whichever button you used to buy it.",
      "The `Examples` page now shows 12 ads from 8 businesses across 7 trades, with a clear note on which businesses are demos.",
    ],
  },
  {
    date: "2026-11-27",
    title: "Google search ads",
    items: [
      "On paid plans, I can now write Google search ads from your website and set them up in your own Google Ads account. They stay paused until you press start, and Google bills your card directly.",
      "I suggest where to show them based on the area you serve, and if a step doesn't work you get a `Try again` button instead of a dead end.",
      "My Black Friday deal started: unlock a pack for `$9` and get 7 bonus credits, or pay for a year of `Ozzy Ad Department` or `Ozzy's AI Marketing Team` and get bonus credits too.",
      "The plumber and HVAC example pages now include Google search ad and TikTok examples, with a free pack box right at the top.",
    ],
  },
  {
    date: "2026-11-26",
    title: "Smoother unlocks",
    items: [
      "After you unlock a pack for `$9`, I bring you straight back to your ads instead of the billing page.",
      "Signing in is better protected. I slow down anyone who keeps guessing passwords.",
    ],
  },
  {
    date: "2026-11-22",
    title: "Meet my AI Marketing Team",
    items: [
      "Meet `Ozzy's AI Marketing Team`, the `Growth Autopilot` plan. It's done for you: we connect your Facebook and Instagram together once, then my team runs your lead ads inside the monthly limit you set and sends you a weekly report.",
      "Prefer to post ads yourself? `Ozzy Ad Department` is the do-it-yourself plan: fresh ads from your website every week and a coach, and you post them.",
      "Roofers got their own free ads page with roofing ad examples.",
    ],
  },
  {
    date: "2026-11-20",
    title: "A clearer free pack",
    items: [
      "Your free pack shows your first 3 ads. Want the rest? Unlock them for `$9` when you download.",
      "Every week your new ads come with `Your Monday swap`, a short guide to which ads to switch out, with links to `Ozzy Ad Coach` and Meta Ads Manager.",
      "Picking a plan on the pricing page now takes you through sign-up and straight to checkout for that plan.",
      "A free ad idea library for local businesses: playbooks for 45 trades, plus pages of hooks, ad copy, offers and seasonal ideas.",
    ],
  },
  {
    date: "2026-11-19",
    title: "Small fixes that add up",
    items: [
      "Every ad card now shows up in Safari, not just the first column.",
      "Open an ad pack that belongs to a different account and I tell you so, with a `Sign in with the other account` button, instead of a blank page.",
      "Each store on a hosted shop platform like Shopify now gets its own free pack.",
    ],
  },
  {
    date: "2026-11-13",
    title: "A sharper Ozzy Studio",
    items: [
      "Before I build your video, I plan the idea first. Then I check my own work and redo it once if it isn't good enough.",
      "My quality check now catches missing pictures, empty or lopsided frames, stacked text and prices dropped from your offer, and I fix them before you see the video.",
      "I use real photos and pieces of your own website, choose from 10 new layout styles and pick music that suits your business. If a finished video comes out silent, I add original music.",
      "Want me to remix a video from YouTube? Send me a screen recording instead, because YouTube blocks those links.",
      "Making videos for a client? I keep your own brand out of them.",
    ],
  },
  {
    date: "2026-11-11",
    title: "Meet Ozzy Studio",
    items: [
      "Meet `Ozzy Studio`. Tell me what you want in a chat and I make a video ad: promos, logo animations and edits of your own clips with captions. Your first video is free.",
      "Want a change? Just say so in the chat and I make a new version.",
    ],
  },
];
