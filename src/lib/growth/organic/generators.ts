// Content for the 7 head-term generator pages under /tools (pure). Each page = a working preview tool (no sign-up),
// then its own copy: what it makes, a worked example on a demo business (public/demo-sites, invented and labelled),
// specs, FAQ and a "how this page was made" note. The sibling-overlap test keeps pages from sharing >50% of body copy.
// House style: src/lib/writing-style.ts. Never "one-click", never automatic Meta publishing, no invented stats.
import type { AdDraft, GeneratorSlug, ListingInput } from "./brand-preview";

export type ToolVariant = "brand" | "facebook" | "instagram" | "website" | "listing" | "calendar" | "templates";

export interface DemoBrand { slug: string; name: string; domain: string; town: string; colors: string[]; logo: string; phone: string; offer: string | null }
export interface GeneratorPage {
  slug: GeneratorSlug;
  path: string;
  name: string;
  /** <title> (the root template adds the brand; never add it here). */
  title: string;
  description: string;
  h1: string;
  intro: string;
  /** Hub card line. */
  blurb: string;
  variant: ToolVariant;
  /** Button label on the tool. */
  button: string;
  makes: string[];
  example: { heading: string; lead: string; demo: DemoBrand | null; drafts: AdDraft[]; after: string };
  specs: { heading: string; rows: Array<[string, string, string]> } | null;
  steps: string[];
  faq: Array<{ q: string; a: string }>;
  howMade: string;
  related: GeneratorSlug[];
}

/** Demo businesses (invented; their sites live in public/demo-sites). Colors = what the preview reads from each site (tested). */
export const DEMO_BRANDS = {
  ridgeback: { slug: "ridgeback-roofing", name: "Ridgeback Roofing", domain: "ridgeback-roofing.komendly.com", town: "Tulsa, OK", colors: ["#f26b1d", "#1d2126", "#f4f1ec"], logo: "/demo-sites/ridgeback-roofing/logo.svg", phone: "(918) 555-0142", offer: "Free roof inspection with photos and a written estimate." },
  coldfront: { slug: "coldfront-heating-air", name: "Coldfront Heating & Air", domain: "coldfront-heating-air.komendly.com", town: "Raleigh, NC", colors: ["#e63946", "#0f2a4a"], logo: "/demo-sites/coldfront-heating-air/logo.svg", phone: "(919) 555-0163", offer: null },
  saltwater: { slug: "saltwater-aesthetics", name: "Saltwater Aesthetics", domain: "saltwater-aesthetics.komendly.com", town: "Scottsdale, AZ", colors: ["#7f9a8a", "#2f3a35", "#f5f1ea"], logo: "/demo-sites/saltwater-aesthetics/logo.svg", phone: "(480) 555-0187", offer: "Complimentary skin consultation." },
  brightnest: { slug: "brightnest-cleaning", name: "Brightnest Home Cleaning", domain: "brightnest-cleaning.komendly.com", town: "Charlotte, NC", colors: ["#b04ac9", "#3b2346", "#fff7fb"], logo: "/demo-sites/brightnest-cleaning/logo.svg", phone: "(704) 555-0191", offer: "$40 off your first deep clean." },
  fernwood: { slug: "fernwood-yard-garden", name: "Fernwood Yard & Garden", domain: "fernwood-yard-garden.komendly.com", town: "Boise, ID", colors: ["#2f6b3f", "#1f3b2a", "#f3efe3"], logo: "/demo-sites/fernwood-yard-garden/logo.svg", phone: "(208) 555-0175", offer: "Free on-site quote for spring cleanup or a new planting bed." },
  gearhouse: { slug: "gearhouse-auto-repair", name: "Gearhouse Auto Repair", domain: "gearhouse-auto-repair.komendly.com", town: "Fort Worth, TX", colors: ["#ffc727", "#121212", "#f5f5f5"], logo: "/demo-sites/gearhouse-auto-repair/logo.svg", phone: "(817) 555-0128", offer: "Free check engine light scan." },
} as const satisfies Record<string, DemoBrand>;

/** Invented listing for the real estate example (no real home). */
export const SAMPLE_LISTING: ListingInput = { area: "Elm Park", price: "$389,000", beds: "3", baths: "2", sqft: "1,640", highlights: "New roof in 2024. Fenced back yard. Two blocks from the park." };
/** Start date for the 30-day example (fixed so the page is stable). */
export const SAMPLE_PLAN_START = "2027-03-01";

/** Shared lines every generator page shows (counted in the overlap test). */
export const SHARED_COPY = {
  honest: "The preview needs no sign-up. The 10 finished ads come with a free account. No card.",
  afterResult: "Like these? Get the 10 finished ads, designed in your brand.",
  exampleLabel: "Demo business. It is invented, and so is its website.",
  draftsAi: "Ozzy, our AI, wrote these drafts from your page. Check every fact before you run them.",
  draftsQuick: "Our AI was busy, so these drafts use the words on your page. Edit them to fit.",
  publish: "You post the ads yourself in Meta Ads Manager, or connect your account and approve each one.",
};

const P = (p: GeneratorPage) => p;

export const GENERATORS: readonly GeneratorPage[] = [
  P({
    slug: "ad-maker", path: "/tools/ad-maker", name: "Free ad maker", variant: "brand", button: "Show my ads",
    title: "Free Ad Maker: Preview Ads From Your Website, No Sign-Up",
    description: "Free ad maker for local businesses. Paste your website and see your logo, colors and 3 ad drafts with no sign-up. The 10 finished ads come with a free account.",
    h1: "Free ad maker: see your ads before you sign up",
    intro: "Paste your website. You see your logo, your colors and 3 ad drafts. That part needs no sign-up. The 10 finished ads come with a free account.",
    blurb: "See your logo, colors and 3 ad drafts with no sign-up. Get 10 finished ads free.",
    makes: [
      "A brand card with your name, logo and colors, read from your site.",
      "3 ad drafts. Each has a headline, the main text and a button.",
      "With a free account: 10 designed image ads you can download and edit.",
    ],
    example: {
      heading: "Example: a roofer in Tulsa",
      lead: "We ran the tool on Ridgeback Roofing's site. It found the orange, the dark gray, the logo and the free inspection offer.",
      demo: DEMO_BRANDS.ridgeback,
      drafts: [
        { angle: "Offer", headline: "Free roof inspection, with photos", primaryText: "We climb up and photograph every problem spot. You get the pictures and a written estimate. You decide.", cta: "Get Offer", overlay: "Free roof inspection" },
        { angle: "Problem", headline: "Storm damage? Missing shingles?", primaryText: "Get your roof checked before the next rain. Ridgeback Roofing fixes leaks and storm damage across Tulsa.", cta: "Book Now", overlay: "Storm damage?" },
        { angle: "Trust", headline: "See what we see on your roof", primaryText: "Every inspection comes with photos. No pressure. Call (918) 555-0142 or book online.", cta: "Call Now", overlay: "Photos of every problem" },
      ],
      after: "These are samples we wrote to show the format. Your drafts come from your own site.",
    },
    specs: {
      heading: "No sign-up vs free account",
      rows: [
        ["Brand card (logo, colors, name)", "No sign-up", "Shown on this page"],
        ["3 ad drafts to copy", "No sign-up", "Copy them into any ad"],
        ["10 finished image ads", "Free account", "4:5 feed size, 1080x1350"],
        ["Edit and download", "Free account", "No card"],
      ],
    },
    steps: ["Paste your homepage link.", "Check the brand card. Fix any color later in the app.", "Copy a draft, or sign up free for the 10 finished ads."],
    faq: [
      { q: "Is there a free ad maker with no sign-up?", a: "The preview is. You see your brand and 3 drafts with no account. To download the 10 finished ads you make a free account. We say that up front." },
      { q: "Do I need design skills?", a: "No. You paste a link. Ozzy picks the layout, sizes and words. You can edit any ad before you download it." },
      { q: "What if the tool reads my site wrong?", a: "Try your homepage. If a color or the logo is off, you can change it in the app before Ozzy makes the ads." },
      { q: "What does it cost after the free ads?", a: "Nothing, unless you pick a plan. You keep your 10 ads either way." },
      { q: "Is there a watermark on the free ads?", a: "Not today. The 10 free ads download clean. If we ever add a small \"Made with Komendly\" tag to free ads, it goes in a corner, and paid plans never have it." },
    ],
    howMade: "We wrote this page by hand. The tool reads one page of your site and asks our AI for 3 drafts. If the AI is busy, it builds drafts from your own words. A person checked the copy on this page.",
    related: ["facebook-ad-generator", "website-to-ads", "ad-templates"],
  }),
  P({
    slug: "facebook-ad-generator", path: "/tools/facebook-ad-generator", name: "Facebook ad generator", variant: "facebook", button: "Make my Facebook ads",
    title: "Facebook Ad Generator: Free AI Ads in Your Brand",
    description: "Free Facebook ad generator. Paste your website and see 3 Facebook ad drafts in a real feed layout, with your logo and colors. Get 10 finished Facebook ads with a free account.",
    h1: "Facebook ad generator: drafts in a real feed layout",
    intro: "Paste your website. You see 3 Facebook ads in the feed, with your logo and colors. Each one fits the text limits. Then get 10 finished ads free.",
    blurb: "3 Facebook ads in a feed layout, cut to Meta's text limits, from your site.",
    makes: [
      "3 feed ads with your page name, logo and colors.",
      "Primary text held to 125 characters, so nothing hides behind \"See more\".",
      "Headlines of 40 characters or less, and a Meta button such as Book Now.",
    ],
    example: {
      heading: "Example: an HVAC company in Raleigh",
      lead: "Coldfront Heating & Air's site is red and navy. The feed preview uses both. The first ad leads with their tune-up offer, word for word.",
      demo: DEMO_BRANDS.coldfront,
      drafts: [
        { angle: "Offer", headline: "$79 furnace or heat pump tune-up", primaryText: "Get your system checked and cleaned before the cold sets in. Upfront price before any work starts.", cta: "Book Now", overlay: "$79 tune-up" },
        { angle: "Problem", headline: "No heat? No AC? We can help.", primaryText: "Furnace blowing cold air? Heat pump won't start? Coldfront fixes it across Raleigh.", cta: "Call Now", overlay: "No heat?" },
        { angle: "Trust", headline: "You see the price first", primaryText: "We tell you what it costs before we start. No surprise bills. Call (919) 555-0163.", cta: "Call Now", overlay: "Price first" },
      ],
      after: "Samples written for the demo site. On your site, the tool only uses offers it finds there.",
    },
    specs: {
      heading: "Facebook ad text and image specs",
      rows: [
        ["Primary text", "125 characters show", "Up to 2,200 allowed; the rest hides behind \"See more\""],
        ["Headline", "About 40 characters", "Longer gets cut on phones"],
        ["Description", "About 30 characters", "Often hidden; don't put key facts here"],
        ["Feed image", "1080x1350 (4:5)", "Takes the most room in the feed"],
        ["Square image", "1080x1080 (1:1)", "Works in feed and right column"],
      ],
    },
    steps: ["Paste your site.", "Read the 3 ads in the feed preview.", "Copy the text, or get the 10 finished ads free."],
    faq: [
      { q: "Is this Facebook ad generator free?", a: "Yes. The feed preview is free with no account. The 10 finished ad images come with a free account. No card." },
      { q: "Will it post the ads to Facebook for me?", a: "No, not on its own. You download the ads and post them in Ads Manager. Or you connect your Meta account in the app and approve each ad first." },
      { q: "Why stop the text at 125 characters?", a: "Facebook shows about 125 characters before it adds \"See more\". Most people never tap it. So the key line goes first." },
      { q: "Which button should my ad use?", a: "Match the job. Book Now for visits, Get Quote for big jobs, Call Now for urgent work. The tool picks one from your site." },
    ],
    howMade: "A person wrote and checked this page. The limits come from Meta's ad specs, which change. Check Ads Manager before you launch.",
    related: ["instagram-ad-maker", "ad-maker", "30-days-of-ads"],
  }),
  P({
    slug: "instagram-ad-maker", path: "/tools/instagram-ad-maker", name: "Instagram ad maker", variant: "instagram", button: "Make my Instagram ads",
    title: "Instagram Ad Maker: Free Story and Feed Ads (9:16, 4:5)",
    description: "Free Instagram ad maker. Paste your website and get Story (9:16), feed (4:5) and square ads in your colors, with safe zones marked. Download the frames free.",
    h1: "Instagram ad maker for Story and feed ads",
    intro: "Paste your website. You get your ad in 3 Instagram sizes, including a 9:16 Story. The safe zones are marked, so text stays clear of the buttons.",
    blurb: "Story (9:16), feed (4:5) and square frames in your colors, with safe zones.",
    makes: [
      "A Story ad frame at 1080x1920, with big short text.",
      "A feed frame at 1080x1350 and a square at 1080x1080.",
      "Lines that show where Instagram puts its profile bar and buttons.",
    ],
    example: {
      heading: "Example: a med spa in Scottsdale",
      lead: "Saltwater Aesthetics uses soft sage and cream. The Story frame keeps the words in the middle, away from the reply bar.",
      demo: DEMO_BRANDS.saltwater,
      drafts: [
        { angle: "Offer", headline: "Free skin consultation", primaryText: "Talk with our team about your skin goals. No cost to come in and ask.", cta: "Book Now", overlay: "Free skin consult" },
        { angle: "Behind the scenes", headline: "Meet the team first", primaryText: "See the room, meet the people, ask your questions. Then decide.", cta: "Learn More", overlay: "Meet our team" },
        { angle: "Trust", headline: "Skin that feels like you again", primaryText: "Facials, peels and laser care in Scottsdale. Book a time that works for you.", cta: "Book Now", overlay: "Feel like you again" },
      ],
      after: "Health ads have extra Meta rules. Skip before-and-after promises and claims about results.",
    },
    specs: {
      heading: "Instagram ad sizes",
      rows: [
        ["Story and Reels", "1080x1920 (9:16)", "Keep text out of the top 14% and bottom 20%"],
        ["Feed, portrait", "1080x1350 (4:5)", "The free ads use this size"],
        ["Feed, square", "1080x1080 (1:1)", "Fine for carousels"],
        ["Caption", "About 125 characters show", "Put the offer in the first line"],
      ],
    },
    steps: ["Paste your site.", "Switch between Story, feed and square.", "Download a frame, or get 10 finished ads free."],
    faq: [
      { q: "What size is an Instagram Story ad?", a: "1080 by 1920 pixels, a 9:16 frame. Keep words out of the top 14% and the bottom 20%. The tool marks those zones." },
      { q: "Can I download the Story frame for free?", a: "Yes. Each frame downloads as an SVG with no account. The 10 finished, designed ads come with a free account." },
      { q: "Do the free ads include Story sizes?", a: "The 10 free ads come in the 4:5 feed size. Paid plans also make square and 9:16 Story sizes." },
      { q: "Can I run the same ad on Facebook and Instagram?", a: "Yes. Meta runs one ad on both. Add a 9:16 version so Stories don't crop it." },
    ],
    howMade: "A person wrote this page. The size rules match our ad size guide. The frames are drawn in your browser from your colors and drafts.",
    related: ["facebook-ad-generator", "ad-templates", "ad-maker"],
  }),
  P({
    slug: "website-to-ads", path: "/tools/website-to-ads", name: "Website to ads", variant: "website", button: "Turn my site into ads",
    title: "AI Ad Generator From Your Website: Paste a URL, Get Ads",
    description: "Paste any page of your website. See what the AI found (offer, phone, services, colors) and 3 ads built from it. No sign-up for the preview; 10 finished ads free with an account.",
    h1: "AI ad generator from your website",
    intro: "Paste a page from your site. First you see what we found on it: your offer, phone, services and colors. Then 3 ads built from those facts.",
    blurb: "See what the AI found on your page, then 3 ads built only from those facts.",
    makes: [
      "A list of what we found: offer, phone, services, logo and colors.",
      "3 ads, each tied to one part of your page.",
      "A clear flag when your page has no offer, so you can add one.",
    ],
    example: {
      heading: "Example: a house cleaner in Charlotte",
      lead: "On Brightnest Home Cleaning's page, the tool found the $40 off offer, the phone number and 6 services. Each ad below uses one of them.",
      demo: DEMO_BRANDS.brightnest,
      drafts: [
        { angle: "From the offer", headline: "$40 off your first deep clean", primaryText: "Baseboards, the microwave, behind the toilet. We bring our own supplies.", cta: "Get Offer", overlay: "$40 off your first clean" },
        { angle: "From a service", headline: "Move-out cleaning, top to bottom", primaryText: "Moving? We clean the empty home so you can hand back the keys.", cta: "Get Quote", overlay: "Move-out cleaning" },
        { angle: "From the about text", headline: "Same small team every visit", primaryText: "Tell us what matters most and we start there. Call (704) 555-0191.", cta: "Call Now", overlay: "Same team every visit" },
      ],
      after: "Pick the page that sells best. A service page often beats the homepage.",
    },
    specs: {
      heading: "What the tool reads on your page",
      rows: [
        ["Name", "Site name or page title", "You can rename it in the app"],
        ["Colors", "Up to 4 from your page styles", "Bright colors first"],
        ["Logo", "An image named logo, or your site icon", "Upload a better one in the app"],
        ["Offer", "A line with free, $ or % off", "Used word for word"],
        ["Phone", "Tap-to-call links", "Shown in a trust ad"],
      ],
    },
    steps: ["Paste the page that sells best.", "Check the found facts.", "Use the drafts, or get 10 finished ads free."],
    faq: [
      { q: "Can AI make an ad from a website URL?", a: "Yes. It reads your page for words, colors and your logo. Then it writes ads from those facts. It does not add prices or claims you don't have." },
      { q: "Which page should I paste?", a: "The page that sells the job you want more of. A service page with a clear offer gives the best drafts." },
      { q: "Why did it say it couldn't read my site?", a: "Some sites block robots or load everything with scripts. Try your homepage. The full ad maker uses a real browser, so it can often still read it." },
      { q: "Does it save my website?", a: "The preview doesn't save your page. If you sign up, Ozzy saves your brand so the next ads match." },
    ],
    howMade: "A person wrote this page. The tool reads one page and lists each fact it used. It drops any draft that has a price or a percent your page doesn't have.",
    related: ["ad-maker", "facebook-ad-generator", "30-days-of-ads"],
  }),
  P({
    slug: "real-estate-ad-generator", path: "/tools/real-estate-ad-generator", name: "Real estate ad generator", variant: "listing", button: "Write my listing ads",
    title: "Real Estate Ad Generator: Listing Ads From Details or a URL",
    description: "Free real estate ad generator for agents. Type the listing details or paste the listing link and get 3 Facebook and Instagram listing ads with fair housing wording. No sign-up.",
    h1: "Real estate ad generator for listing ads",
    intro: "Type the beds, baths, price and best feature. Or paste the listing link. You get 3 listing ads that describe the home, not the buyer.",
    blurb: "Listing details or a link in, 3 listing ads out, with fair housing wording.",
    makes: [
      "3 listing ads: just listed, best feature, and book a tour.",
      "Wording about the home and the area only, for fair housing.",
      "Your colors and logo too, if you add your own site.",
    ],
    example: {
      heading: "Example: an invented listing",
      lead: "This home is made up. We typed its details into the tool. The 3 ads below are what the tool wrote with its rules, with no AI.",
      demo: null,
      drafts: [],
      after: "Meta treats home sale ads as a Housing ad. You can't target by age, gender or ZIP code.",
    },
    specs: {
      heading: "Listing ad rules to know",
      rows: [
        ["Meta ad category", "Housing", "Pick it in Ads Manager for every listing ad"],
        ["Targeting", "No age, gender or ZIP", "Location needs a wider radius"],
        ["Wording", "Describe the home", "Skip words about who should live there"],
        ["Photos", "Your own listing photos", "Use the brightest room first"],
      ],
    },
    steps: ["Type the details, or paste the listing link.", "Read the 3 ads.", "Copy them, or get 10 finished ads free from your own site."],
    faq: [
      { q: "Can I make real estate ads from a listing link?", a: "Yes. Paste the link and the tool reads the page. If the site blocks it, type the beds, baths, price and a feature." },
      { q: "What is fair housing wording?", a: "Describe the home and the area. Skip words about the people who should buy it, like \"perfect for families\". The tool follows that rule." },
      { q: "Do I need the Housing category on Meta?", a: "Yes. Meta asks you to pick Housing for home sale and rental ads. It limits some targeting." },
      { q: "Can it make ads for my agent brand too?", a: "Yes. Paste your own site in the free ad maker and Ozzy makes 10 ads in your brand." },
    ],
    howMade: "A person wrote this page. The Meta rule notes come from our trade playbook for agents. Check Meta's current Housing rules before you launch.",
    related: ["website-to-ads", "facebook-ad-generator", "ad-templates"],
  }),
  P({
    slug: "30-days-of-ads", path: "/tools/30-days-of-ads", name: "30 days of ads", variant: "calendar", button: "Make my 30 days",
    title: "30 Days of Ads: Free Ad Calendar for Your Trade and Season",
    description: "Pick your trade and a start date. Get a 30-day ad calendar with an ad idea for each day, dated events and a CSV. Week 1's ads are made free from your website.",
    h1: "30 days of ads for your trade",
    intro: "Pick your trade and a start date. You get one ad idea or task for each of the next 30 days. Week 1's ads are made free from your website.",
    blurb: "A day-by-day ad plan for your trade and season. Week 1's ads made free.",
    makes: [
      "A 30-day plan: offer, trust, service, question, season and Story days.",
      "Dated moments, like Mother's Day, on the day to start the ads.",
      "Week 1 drafts from your site, and a CSV of the whole plan.",
    ],
    example: {
      heading: "Example: a landscaper in Boise, starting March 1",
      lead: "Here is week 1 for Fernwood Yard & Garden, straight from the plan tool. Spring is the season, so day 5 is a spring cleanup ad.",
      demo: DEMO_BRANDS.fernwood,
      drafts: [],
      after: "The 10 free ads cover week 1 and more. After that, a plan keeps new ads coming each week.",
    },
    specs: {
      heading: "The weekly rhythm",
      rows: [
        ["Day 1", "Offer ad", "One clear offer with an end date"],
        ["Day 2", "Trust ad", "License, reviews or real job photos"],
        ["Day 3", "Service ad", "One job per ad"],
        ["Day 4", "Question ad", "Open with the customer's problem"],
        ["Day 5", "Season ad", "Tied to this season or a dated event"],
        ["Day 6", "Story ad", "10 seconds of the work, 9:16"],
        ["Day 7", "Check and keep", "Keep the best two, pause the rest"],
      ],
    },
    steps: ["Pick your trade and start date.", "Read or download the plan.", "Paste your site for week 1's ads."],
    faq: [
      { q: "Do I need a new ad every day?", a: "No. The plan gives a new idea most days. Day 7 is for checking. Keep the ads that bring calls and pause the rest." },
      { q: "Where do the ideas come from?", a: "From our hand-written playbook for each trade, plus US holiday dates. They are ideas, not results." },
      { q: "What is free here?", a: "The full 30-day plan and the CSV need no account. Week 1's finished ads come with a free account, made from your site." },
      { q: "Does it work for any season?", a: "Yes. Pick any start date. The plan uses that season and any dated events in the 30 days." },
    ],
    howMade: "A person wrote this page. The plan comes from our trade playbooks and US holiday rules, with no AI. The week 1 drafts use our AI when it is free.",
    related: ["ad-maker", "ad-templates", "facebook-ad-generator"],
  }),
  P({
    slug: "ad-templates", path: "/tools/ad-templates", name: "Ad templates in your brand", variant: "templates", button: "Fill templates with my brand",
    title: "Free Ad Templates Filled With Your Brand (Facebook, Instagram)",
    description: "Free Facebook and Instagram ad templates filled with your logo, colors and words from your website. 4 layouts in square, portrait and Story sizes. Download the SVG files free.",
    h1: "Ad templates filled with your brand",
    intro: "Most templates come blank. Paste your website and these fill with your logo, colors and words. Download each one free and edit it.",
    blurb: "4 ad layouts filled with your logo, colors and words. Free SVG downloads.",
    makes: [
      "4 layouts: big offer, photo with headline, customer review, and event.",
      "3 sizes each: square, portrait and Story.",
      "Live text in SVG, so Canva, Figma or Photopea can edit it.",
    ],
    example: {
      heading: "Example: an auto shop in Fort Worth",
      lead: "Gearhouse Auto Repair is yellow and black. Here are the templates filled with its colors, name and free scan offer.",
      demo: DEMO_BRANDS.gearhouse,
      drafts: [
        { angle: "Big offer", headline: "Free check engine light scan", primaryText: "Find out what it means before you pay for anything.", cta: "Book Now", overlay: "Free scan" },
        { angle: "Photo with headline", headline: "Brakes squeaking? Come see us", primaryText: "", cta: "Book Now", overlay: "" },
        { angle: "Event", headline: "Free AC check week", primaryText: "", cta: "Book Now", overlay: "" },
      ],
      after: "The review layout keeps a blank for a real review. We never write reviews for you.",
    },
    specs: {
      heading: "Template files",
      rows: [
        ["Square", "1080x1080", "Feed and carousels"],
        ["Portrait", "1080x1350", "Most room in the feed"],
        ["Story", "1080x1920", "Stories and Reels"],
        ["Format", "SVG with live text", "Export a PNG or JPG for Ads Manager"],
      ],
    },
    steps: ["Paste your site.", "Pick a layout and size.", "Download, edit, export."],
    faq: [
      { q: "Are these ad templates free?", a: "Yes. The filled templates download free with no account. You can use them for your own business ads." },
      { q: "Why does the review template have a blank?", a: "Reviews must be real. Paste a true quote from a customer, with their OK." },
      { q: "Which program opens the files?", a: "Any editor that opens SVG. Canva (upload), Figma, Photopea and Inkscape all work." },
      { q: "Can I get the plain templates?", a: "Yes. The blank versions are below the tool. They have no brand and no photo." },
    ],
    howMade: "A person wrote this page and drew the layouts. Your colors and words fill them in your browser. Nothing is saved.",
    related: ["instagram-ad-maker", "ad-maker", "30-days-of-ads"],
  }),
];

export const getGenerator = (slug: string) => GENERATORS.find((g) => g.slug === slug);
/** New pages (not yet in FREE_TOOLS or RESOURCE_TOOLS): listed in the /tools hub and the sitemap from here. */
export const NEW_GENERATOR_SLUGS: readonly GeneratorSlug[] = ["website-to-ads", "facebook-ad-generator", "instagram-ad-maker", "real-estate-ad-generator", "30-days-of-ads"];
export const newGeneratorPages = () => GENERATORS.filter((g) => NEW_GENERATOR_SLUGS.includes(g.slug));

/** All body copy of one page (what a reader sees below the H1), for the sibling-overlap check. */
export function pageBodyCopy(g: GeneratorPage): string {
  return [
    g.intro, ...g.makes, g.example.heading, g.example.lead, ...g.example.drafts.flatMap((d) => [d.headline, d.primaryText]), g.example.after,
    ...(g.specs ? [g.specs.heading, ...g.specs.rows.flat()] : []), ...g.steps, ...g.faq.flatMap((f) => [f.q, f.a]), g.howMade,
    SHARED_COPY.honest, SHARED_COPY.exampleLabel, SHARED_COPY.publish,
  ].join("\n");
}

/** Share of A's 3-word shingles that also appear in B (0-1). */
export function shingleOverlap(a: string, b: string, n = 3): number {
  const grams = (s: string) => {
    const w = s.toLowerCase().replace(/[^a-z0-9$% ]+/g, " ").split(/\s+/).filter(Boolean);
    const out = new Set<string>();
    for (let i = 0; i + n <= w.length; i++) out.add(w.slice(i, i + n).join(" "));
    return out;
  };
  const A = grams(a), B = grams(b);
  if (!A.size) return 0;
  let hit = 0;
  for (const g of A) if (B.has(g)) hit++;
  return hit / A.size;
}
