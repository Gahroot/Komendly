// "How to post your ads on Meta": one source for the results-page guide, the billing page (Ad Department),
// the ZIP's ad-text.txt and emails. Pure, no imports. Steps describe Meta Ads Manager as it works for a small
// business; no promises about results.

export interface GuideStep {
  /** Which job the step does (the pack page fills in goal and website links by id). */
  id?: "before" | "save" | "manager" | "budget" | "ads" | "wait";
  title: string;
  text: string;
  /** Extra line for the ZIP's ad-text.txt only (the results page has a button instead). */
  fileNote?: string;
  /** Replaces `text` in the ZIP's ad-text.txt only (a step about on-screen buttons). */
  fileText?: string;
  /** Links the results page shows under the step (the ZIP gets them through fileNote). */
  links?: { label: string; href: string }[];
}

export const LAUNCH_GUIDE_TITLE = "How to post your ads on Meta";
export const FACEBOOK_PAGE_URL = "https://www.facebook.com/pages/create";
export const ADS_MANAGER_URL = "https://adsmanager.facebook.com";

export const LAUNCH_GUIDE_STEPS: readonly GuideStep[] = [
  {
    id: "before",
    title: "Before you start",
    text: "You need a Facebook Page for your business, a Meta ads account and a card on file to pay for ads. No budget yet? You can also post one ad as a normal Facebook or Instagram post.",
    fileNote: `Make a Facebook Page: ${FACEBOOK_PAGE_URL} . Meta ads account: ${ADS_MANAGER_URL}`,
    links: [{ label: "Make a Facebook Page", href: FACEBOOK_PAGE_URL }, { label: "Open Meta Ads Manager", href: ADS_MANAGER_URL }],
  },
  { id: "save", title: "Save your ads", text: "On a phone, tap Save to phone under each ad you like. On a computer, use Download all: the ZIP has every ad, sorted into folders by size, plus ad-text.txt with the words for each ad.", fileText: "These pictures are your ads. Use the ones you like. The words for each one are at the bottom of this file." },
  { id: "manager", title: "Open Meta Ads Manager", fileNote: `Ads Manager: ${ADS_MANAGER_URL}`, text: "Use the Open Meta Ads Manager button below and tap Create. Pick Sales if people buy on your website. Pick Leads if they call, book or fill in a form." },
  { id: "budget", title: "Set budget and audience", text: "Budget: $10 to $20 a day is a good start. Location: the area where your customers are. Leave the audience and where your ads show on their automatic settings. Meta finds the right people for you." },
  { id: "ads", title: "Add 3 to 5 ads", text: "Add one ad for each image you like, all in the same campaign. Paste the main text and headline (use the Copy buttons under each ad), add your website link, pick a button like Shop now or Book now, then Publish." },
  { id: "wait", title: "Wait 4 days, then keep the best", text: "Don't change anything for 4 days, even if day 1 looks slow. Then turn off the ads that cost the most for each result and keep the best one running. Add fresh ads next to it every week." },
];

type GuideGoal = "leads" | "sales" | "awareness" | "traffic" | "app_installs" | "auto";
/** Meta's own name for each goal, as it appears on the "Create" screen. */
const META_OBJECTIVE: Record<Exclude<GuideGoal, "auto">, string> = { leads: "Leads", sales: "Sales", awareness: "Awareness", traffic: "Traffic", app_installs: "App promotion" };

/**
 * The guide for one pack. With a known goal the "Pick Sales or Leads" line becomes the one answer (Ozzy chose it when the
 * pack's goal was "auto", otherwise the owner did). `goal`/`resolvedGoal` are the run's own fields. The ZIP and the
 * results page both call this, so the wording stays the same.
 */
export function launchGuideSteps(input: { goal?: GuideGoal | null; resolvedGoal?: GuideGoal | null } = {}): GuideStep[] {
  const effective = input.resolvedGoal && input.resolvedGoal !== "auto" ? input.resolvedGoal : input.goal && input.goal !== "auto" ? input.goal : null;
  if (!effective) return [...LAUNCH_GUIDE_STEPS];
  const by = input.goal === "auto" || !input.goal ? "Ozzy chose this for your ads" : "you chose this for your ads";
  return LAUNCH_GUIDE_STEPS.map((s) => (s.id === "manager"
    ? { ...s, text: `Use the Open Meta Ads Manager button below and tap Create. Pick ${META_OBJECTIVE[effective]} (${by}).` }
    : s));
}

/**
 * The weekly half of the offer ("losers replaced every week"), done by hand until Meta approves direct publishing.
 * Shown on the Weekly Drop card and in the Monday email, only to someone who downloaded last week's ads. Same rules as step 5 above.
 */
export const WEEKLY_SWAP_TITLE = "Your Monday swap";

export const WEEKLY_SWAP_STEPS: readonly GuideStep[] = [
  { title: "Ask Ozzy which ads lost", text: "In Ads Manager, export last week's results (Reports, Export table data), or take a screenshot of your ads table. Upload it to Ozzy Ad Coach: he says which ads to keep and which to turn off." },
  { title: "Turn the losers off", text: "Switch off the ads he flags, usually the ones that cost the most per result. Leave the winners alone." },
  { title: "Add this week's ads", text: "Add 2 or 3 of this week's new ads to the same ad set. Paste each ad's text (Copy main text and Copy headline under the ad, or ad-text.txt), then Publish. Keep 3 to 5 ads running at a time." },
];

/** Which size goes where (Meta picks the placement; uploading both sizes lets each spot use the right one). */
export const LAUNCH_GUIDE_SIZES: readonly { ratio: string; where: string }[] = [
  { ratio: "4:5", where: "Facebook and Instagram feeds (use this one if you upload only one size)" },
  { ratio: "9:16", where: "Stories and Reels (tall, full screen). Add it as a second size when you set up the ad" },
  { ratio: "1:1", where: "Fine everywhere in the feed, and the right panel on Facebook" },
];

/** What "good" looks like after 4 days, in plain words. */
export const LAUNCH_GUIDE_GOOD: readonly string[] = [
  "If more than 1 in 100 people who see the ad tap it, they like it.",
  "Paying under $1.50 for each tap is a healthy start for most small businesses.",
  "The real test: what each sale or lead costs you, compared with what a customer is worth to you.",
  "No sales yet after 4 days at $10 a day is normal. Keep the best ad, add new ones, give it another week.",
];

export interface AdText {
  files: string[];
  headline: string;
  body: string | null;
  cta: string | null;
}

/** What the copy buttons put on the clipboard: only the words, never a label, so nothing extra gets pasted into the live ad. */
export function adCopyParts(ad: { headline: string; body: string | null }): { main: string | null; headline: string } {
  return { main: ad.body?.trim() || null, headline: ad.headline.trim() };
}

/** The folder a file goes in, by size (the ZIP's folders and ad-text.txt use the same names). */
export const ZIP_FOLDERS: readonly { ratio: string; folder: string; where: string }[] = [
  { ratio: "4:5", folder: "Feed-4x5", where: "Facebook and Instagram feeds. Start here." },
  { ratio: "9:16", folder: "Stories-9x16", where: "Stories and Reels (tall, full screen)" },
  { ratio: "1:1", folder: "Square-1x1", where: "Square, fine everywhere in the feed" },
];

/** One step as it reads inside the ZIP's ad-text.txt: no on-screen buttons, links written out. */
function guideStepForFile(s: GuideStep): string {
  const text = s.fileText ?? s.text.replace("Use the Open Meta Ads Manager button below", "Open Meta Ads Manager").replace(" (use the Copy buttons under each ad)", " (they are listed at the bottom of this file)");
  return s.fileNote ? `${text} ${s.fileNote}` : text;
}

/** ad-text.txt for the ZIP: where to start, the guide, then each ad's copy next to its file names. This is a file to read, so the copy is labelled. */
export function adTextFile(brand: string, ads: AdText[], opts: { goal?: GuideGoal | null; resolvedGoal?: GuideGoal | null; url?: string | null } = {}): string {
  const folders = ZIP_FOLDERS.filter((z) => ads.some((a) => a.files.some((f) => f.startsWith(`${z.folder}/`))));
  const lines = [
    `Your ads for ${brand}, made by Komendly`,
    "",
    "START HERE",
    ...(folders.length ? [`Your pictures are in folders by size. Open ${folders[0].folder} first.`, ...folders.map((z) => `- ${z.folder}: ${z.where}`)] : []),
    "Below: the steps to post them, then the words for each picture.",
    "",
    `${LAUNCH_GUIDE_TITLE.toUpperCase()} (Facebook + Instagram)`,
    ...launchGuideSteps(opts).map((s, i) => `${i + 1}. ${s.title}: ${guideStepForFile(s)}${s.id === "ads" && opts.url ? ` Your website link: ${opts.url}` : ""}`),
    "",
    "WHICH SIZE GOES WHERE",
    ...LAUNCH_GUIDE_SIZES.map((z) => `- ${z.ratio}: ${z.where}`),
    "",
    "WHAT GOOD LOOKS LIKE AFTER 4 DAYS",
    ...LAUNCH_GUIDE_GOOD.map((g) => `- ${g}`),
    "",
    "AD TEXT (paste into Meta next to the matching image)",
  ];
  for (const ad of ads) {
    if (!ad.files.length) continue;
    lines.push("", `--- ${ad.files.join(", ")}`, `Headline: ${ad.headline}`);
    if (ad.body) lines.push(`Primary text: ${ad.body}`);
    if (ad.cta) lines.push(`Button idea: ${ad.cta}`);
  }
  return `${lines.join("\r\n")}\r\n`;
}
