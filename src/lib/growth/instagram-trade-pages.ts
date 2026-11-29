// /ad-examples/<trade>/instagram pages: hand-written Instagram ad playbooks per trade (feed 4:5, Story/Reel 9:16,
// carousels, captions, hashtags). Pure TS. Example ads use placeholders ([Your business], [your town]), never real or
// invented business names. Demo images come from Komendly demo sites (invented businesses) and are labelled as such.
import { getIndustry, type Industry } from "../ads/industries";
import type { SampleAd } from "./industry-examples";
import { playbook } from "./trade-playbooks";

export interface IgStory { title: string; beats: string[] }
export interface IgCarousel { title: string; slides: string[] }
export interface IgDemo { src: string; alt: string; business: string; note: string }
export interface IgTemplate { layout: "offer" | "photo-headline" | "review" | "announcement"; why: string }

export interface IgTradeContent {
  slug: string;
  title: string;
  h1: string;
  description: string;
  intro: string;
  /** Trade-by-Instagram angles: why this trade's Instagram ads differ from its Facebook ads. */
  angles: Array<{ title: string; detail: string }>;
  /** Feed ads, 4:5. */
  feed: SampleAd[];
  /** Story and Reel concepts, 9:16. */
  stories: IgStory[];
  carousels: IgCarousel[];
  captionNotes: string[];
  captionSample: string;
  hashtags: string[];
  hashtagNote: string;
  faq: Array<{ q: string; a: string }>;
  template: IgTemplate;
  demo?: IgDemo;
}

/** Instagram ad specs (Meta and Instagram help pages, checked 29 Nov 2026). Shared by every page. */
export const IG_SPECS: ReadonlyArray<{ format: string; size: string; note: string }> = [
  { format: "Feed image or video", size: "1080 x 1350 px (4:5)", note: "Takes the most room in the feed. Square 1080 x 1080 also works." },
  { format: "Story", size: "1080 x 1920 px (9:16)", note: "Keep about 250 px at the top and bottom free of text." },
  { format: "Reel", size: "1080 x 1920 px (9:16)", note: "The caption and buttons cover the bottom. Keep text in the upper middle." },
  { format: "Carousel", size: "2 to 10 cards, 1080 x 1350 or 1080 x 1080", note: "Use one shape for every card. Card 1 must work alone." },
  { format: "Caption (primary text)", size: "Up to 2,200 characters", note: "Only about the first 125 show before 'more'. Put the hook there." },
  { format: "Hashtags", size: "Up to 5 per post", note: "Instagram cut the limit to 5 in December 2025." },
];

export const IG_SPECS_CHECKED = "29 Nov 2026";

const feed = (a: Omit<SampleAd, "business" | "city">): SampleAd => ({ business: "4:5 feed ad", city: "[your town]", ...a });

export const IG_TRADES: readonly IgTradeContent[] = [
  {
    slug: "plumbers",
    title: "Instagram Ad Examples for Plumbers: Feed, Story and Reel Ideas",
    h1: "Instagram ad examples for plumbers",
    description: "Instagram ad examples for plumbers: 4:5 feed ads, 9:16 Story and Reel scripts, carousel ideas, caption and hashtag notes, and Instagram ad sizes. Make yours free.",
    intro: "Nobody opens Instagram during a flood. They search Google. But people scroll Instagram at night and save names. So plumbing ads here sell the planned job and the person who shows up.",
    angles: [
      { title: "Sell the planned job", detail: "Water heaters, fixture swaps and repipes get planned weeks ahead. Point Instagram at those jobs. Keep leak and clog ads on Facebook and Google." },
      { title: "Show the face at the door", detail: "A Reel of your plumber saying hi beats a stock photo of a wrench. People want to see who walks into their home." },
      { title: "Make the fix look calm", detail: "Show the end state: dry floor, neat pipes, tools on a mat. Calm sells better than chaos on Instagram." },
      { title: "Teach one quick tip", detail: "A short tip like where the main shutoff is gets saved and shared. Put your name and number on the last frame." },
    ],
    feed: [
      feed({ hook: "This is where your main water shutoff is.", headline: "Save this. Then call us.", primaryText: "Find your main shutoff before you need it. It's often near the water heater or where the pipe enters the house. [Your business] can show you on your next visit in [your town].", offer: "a shutoff check on any visit", cta: "Call now", angle: "A tip worth saving keeps your name on their phone for the day something leaks." }),
      feed({ hook: "Cold shower again?", headline: "Water heater quote today", primaryText: "Water heaters give signs before they quit. Rusty hot water. Popping sounds. Hot water that runs out fast. [Your business] gives same-day quotes in [your town]. You see the price before we start.", offer: "a same-day water heater quote", cta: "Get quote", angle: "Names signs the viewer can check tonight, then gives one planned next step." }),
    ],
    stories: [
      { title: "Meet your plumber (Story, 3 frames)", beats: ["Frame 1: Your plumber at the van door. Text: 'Hi, I'm [name].'", "Frame 2: Boot covers on. Tools on a mat inside the home.", "Frame 3: Text: 'Upfront price. Clean floors.' Button: Call now."] },
      { title: "Old tank, new tank (Reel, 12 seconds)", beats: ["0 to 2 s: Rusty old tank. Text: 'This was 14 years old.'", "2 to 9 s: Fast cuts of the swap and the new tank.", "9 to 12 s: Plumber to camera: 'Quote the same day. [Your business].'"] },
    ],
    carousels: [
      { title: "4 signs your water heater is near the end", slides: ["Cover: Is your water heater near the end?", "Rusty water from the hot tap", "Popping or rumbling sounds", "Hot water runs out fast", "Water at the base of the tank", "Last card: Same-day quote from [Your business]"] },
      { title: "What our drain price includes", slides: ["Cover: One drain price. No surprises.", "We tell you the price before we start", "We clear the line and test it", "We clean up when we're done", "Last card: Book online or call [phone]"] },
    ],
    captionNotes: ["Put the hook and your town in the first line.", "Say how you price, like 'price before we start'. Skip prices you can't keep.", "End with one action: call or tap the button."],
    captionSample: "Cold shower again? [Your business] gives same-day water heater quotes in [your town]. You see the price before we start. Tap Call now.",
    hashtags: ["#[yourtown]plumber", "#[yourtown]homes", "#waterheater", "#plumbingtips", "#[yourbusiness]"],
    hashtagNote: "Use these on your organic posts. In an ad, a hashtag is a link that can pull people off your ad, so use one at most.",
    faq: [
      { q: "Do Instagram ads work for plumbers?", a: "They can, for planned work. Few people open Instagram during a leak. Run water heater, fixture and repipe ads here. Judge them on calls and booked jobs, not likes." },
      { q: "Should a plumber use Reels or photos?", a: "Use both. A short Reel of your plumber builds trust. A 4:5 photo of a finished job states the offer. Test one of each with the same offer." },
      { q: "What should a plumbing ad on Instagram show?", a: "Real people and real jobs. Show your plumber, your van and a clean finished install. Skip stock photos of wrenches and water drops." },
      { q: "Can I run my Facebook plumbing ad on Instagram too?", a: "Yes. One Meta ad can run on both. Add a 4:5 image for feeds and a 9:16 version for Stories and Reels. Check each crop before you publish." },
    ],
    template: { layout: "offer", why: "One offer in big type, like a same-day water heater quote." },
  },
  {
    slug: "roofers",
    title: "Instagram Ad Examples for Roofers: Drone Reels, Before/After Feed Ads",
    h1: "Instagram ad examples for roofers",
    description: "Instagram ad examples for roofing companies: drone Reels, before/after feed ads in 4:5, Story scripts, carousel ideas, caption and hashtag notes and ad sizes.",
    intro: "A new roof looks great from the sky. Instagram is built for that view. Roofing ads here win with drone shots, crew Reels and before/after pairs from streets near you.",
    angles: [
      { title: "Lead with the drone shot", detail: "A slow drone pass over a finished roof stops the scroll. Few homeowners have seen their own roof from above." },
      { title: "Before and after, same angle", detail: "Shoot the old roof and the new roof from the same spot. The swap does the selling." },
      { title: "Show the crew and the cleanup", detail: "Homeowners fear nails in the yard. Show the magnet sweep and the tarps on the bushes." },
      { title: "Name the street, not just the town", detail: "'Just finished on [street]' tells neighbors you work nearby. Get the homeowner's OK first." },
    ],
    feed: [
      feed({ hook: "Same house. 3 days apart.", headline: "Free roof inspection", primaryText: "Old roof on the left. New roof on the right. [Your business] did this job in [your town] last week. We'll inspect yours for free and send photos of what we find.", offer: "a free roof inspection with photos", cta: "Get quote", angle: "The before/after pair is the proof. The offer is low-risk: photos, not a sales pitch." }),
      feed({ hook: "Your roof is 20 years old. Now what?", headline: "See your roof before you decide", primaryText: "Most people never see their own roof. We fly a drone over it and show you the photos. Then you decide. [Your business], licensed and insured in [your town].", offer: "a drone roof check", cta: "Get quote", angle: "Turns a scary question into a simple first step: look first, decide later." }),
    ],
    stories: [
      { title: "Drone reveal (Reel, 10 seconds)", beats: ["0 to 2 s: Drone rises over the old roof. Text: 'Before.'", "2 to 7 s: Cut to the same angle, new roof. Text: 'After. [street name].'", "7 to 10 s: Logo and 'Free inspection'. Button: Get quote."] },
      { title: "Day one to done (Story, 4 frames)", beats: ["Frame 1: Crew arrives at 7 a.m. Text: 'Day 1.'", "Frame 2: Tear-off with tarps on the plants.", "Frame 3: Magnet sweep in the yard. Text: 'We pick up every nail.'", "Frame 4: Finished roof. Button: Get quote."] },
    ],
    carousels: [
      { title: "What a roof replacement looks like, day by day", slides: ["Cover: Your roof replacement, day by day", "Day 1: Tear-off and tarps", "Day 1: Deck check and repairs", "Day 2: Underlayment and shingles", "Day 2: Cleanup and magnet sweep", "Last card: Free inspection with photos"] },
      { title: "Repair or replace? 4 photos that tell you", slides: ["Cover: Repair or replace?", "Curled shingle edges", "Bald spots with no granules", "Soft or sagging deck", "Stains on the ceiling inside", "Last card: Send us a photo. We'll tell you."] },
    ],
    captionNotes: ["Open with the street or town and what changed.", "Say what the inspection includes, like photos you keep.", "Skip storm scare lines. Calm and local works better."],
    captionSample: "Same house, 3 days apart. New roof on [street] in [your town]. Want to see yours from above? Free inspection with photos. Tap Get quote.",
    hashtags: ["#[yourtown]roofing", "#roofreplacement", "#beforeandafter", "#dronephotography", "#[yourbusiness]"],
    hashtagNote: "Instagram allows 5 hashtags. Use them on organic posts. In ads, skip them so the tap goes to your quote form.",
    faq: [
      { q: "Do roofers need drone footage for Instagram ads?", a: "It helps a lot but isn't required. A phone photo from the street, before and after, also works. Shoot both from the same spot." },
      { q: "What roofing ad works best on Instagram?", a: "Before/after feed ads and short drone Reels fit Instagram best. Pair them with one offer, like a free inspection with photos." },
      { q: "Can I post customer homes in my roofing ads?", a: "Ask first. Get the homeowner's OK in writing before you show the house or name the street. Many say yes after a good job." },
      { q: "How do I make a roofing ad for Instagram Stories?", a: "Use 1080 x 1920 px. Keep text away from the top and bottom 250 px. Three or four frames is enough: before, work, after, offer." },
    ],
    template: { layout: "photo-headline", why: "Your job photo with one line of text across the bottom." },
    demo: { src: "/ads/samples/ridgeback-ad-3.jpg", alt: "Ridgeback Roofing demo ad: After the storm, book a free roof inspection", business: "Ridgeback Roofing", note: "Ridgeback Roofing is a demo business, not a real company. Ozzy made this square ad from its demo website." },
  },
  {
    slug: "hvac",
    title: "Instagram Ad Examples for HVAC Companies: Reels, Stories and Feed Ads",
    h1: "Instagram ad examples for HVAC companies",
    description: "Instagram ad examples for HVAC companies: tune-up feed ads in 4:5, tech Reels and Stories in 9:16, carousel ideas, captions, hashtags and Instagram ad sizes.",
    intro: "HVAC work is hidden in an attic or a closet. Instagram lets you show it. The best HVAC ads here show a tech explaining one thing, a clean install and a tune-up offer before the rush.",
    angles: [
      { title: "Let the tech explain", detail: "A 15-second Reel of a tech pointing at a dirty filter teaches more than a page of text. Homeowners trust a real tech." },
      { title: "Sell the tune-up, not the breakdown", detail: "When the AC quits, people call. They don't scroll. Use Instagram to book tune-ups and plans in the weeks before the rush." },
      { title: "Show the clean install", detail: "A neat new unit, sealed lines and a tidy closet look great on camera. It shows care without saying it." },
      { title: "Use the thermostat as the hook", detail: "A close-up of a thermostat reading 82 inside says the problem with no words. Then show the fix." },
    ],
    feed: [
      feed({ hook: "This filter came out of a [your town] home last week.", headline: "Book your AC tune-up", primaryText: "Dirty filters make your AC work harder. A tune-up checks the filter, the coils and the parts that wear out. [Your business] has tune-up slots open this month. Book online in a minute.", offer: "a set tune-up price", cta: "Book now", angle: "A gross close-up stops the scroll. The tune-up offer gives an easy next step." }),
      feed({ hook: "Your furnace worked last spring. Will it in January?", headline: "Furnace check before the cold", primaryText: "Find out now, not on the coldest night. [Your business] checks your furnace or heat pump and tells you what we see. Plan members get first pick of repair times.", offer: "a maintenance plan with priority scheduling", cta: "Book now", angle: "Asks a question the owner can't answer yet, then sells the plan as peace of mind." }),
    ],
    stories: [
      { title: "Tech tip (Reel, 15 seconds)", beats: ["0 to 2 s: Tech holds a dirty filter. Text: 'When did you last change this?'", "2 to 11 s: Shows where the filter goes and how often to check it.", "11 to 15 s: 'Or let us do it. Tune-ups this month.' Button: Book now."] },
      { title: "Install day (Story, 3 frames)", beats: ["Frame 1: Old unit on the truck. Text: 'Out with the old.'", "Frame 2: New unit set and sealed.", "Frame 3: Thermostat at 72. Text: 'Free in-home quote.' Button: Book now."] },
    ],
    carousels: [
      { title: "What's in our AC tune-up", slides: ["Cover: What a tune-up checks", "Filter and airflow", "Coils and drain line", "Electrical parts and capacitor", "Thermostat test", "Last card: Book a tune-up with [Your business]"] },
      { title: "Repair or replace your system?", slides: ["Cover: Repair or replace?", "How old is the system?", "How often has it needed repair?", "Do some rooms never feel right?", "Last card: Free in-home quote with options in writing"] },
    ],
    captionNotes: ["Lead with the season: 'AC tune-ups before the heat'.", "Name what the tune-up checks. Vague 'service' sounds like a sales visit.", "Mention rebates only when you can name the program."],
    captionSample: "AC tune-ups before the heat. [Your business] checks the filter, coils and parts that wear out. Slots open in [your town] this month. Tap Book now.",
    hashtags: ["#[yourtown]hvac", "#actuneup", "#hvactech", "#homecomfort", "#[yourbusiness]"],
    hashtagNote: "Five is the cap. Put them on organic posts and tech Reels. Leave them off paid ads so people tap your button.",
    faq: [
      { q: "Do Instagram ads work for HVAC companies?", a: "They work best for planned work: tune-ups, plans and replacement quotes. Run them before the hot and cold rush. Use Facebook and Google for no-heat and no-AC calls." },
      { q: "What video should an HVAC company post on Instagram?", a: "A short tech tip. One tech, one thing, under 15 seconds. End with the offer and your name on screen." },
      { q: "When should HVAC Instagram ads start?", a: "Start tune-up ads 3 to 4 weeks before your first hot or cold week. Then the ads are tested by the time people care." },
      { q: "Can I mention rebates in HVAC ads?", a: "Only when you can name the program and the customer qualifies. Programs change often. Link to the program page in your ad." },
    ],
    template: { layout: "offer", why: "A tune-up price or plan offer in big type." },
    demo: { src: "/ads/samples/coldfront-ad-2.jpg", alt: "Coldfront Heating & Air demo ad: Does warm air mean it's time for AC repair?", business: "Coldfront Heating & Air", note: "Coldfront Heating & Air is a demo business, not a real company. Ozzy made this square ad from its demo website." },
  },
  {
    slug: "dentists",
    title: "Instagram Ad Examples for Dentists: Team Reels, Feed Ads and Stories",
    h1: "Instagram ad examples for dentists",
    description: "Instagram ad examples for dental offices: meet-the-team Reels, 4:5 feed ads, Story scripts, carousels and the Meta rules on health claims. Plus Instagram ad sizes.",
    intro: "People pick a dentist they feel safe with. Instagram shows the faces, the room and the first visit. Dental ads here sell comfort and convenience, not teeth.",
    angles: [
      { title: "Meet the dentist first", detail: "A 20-second Reel of the dentist saying hello lowers fear. Nervous patients want to see who they'll meet." },
      { title: "Show the first visit step by step", detail: "A carousel of check-in, the chair and the exam answers 'what happens?' before anyone asks." },
      { title: "Sell the hours", detail: "Evening and Saturday slots are a real reason to switch. Put them in big text." },
      { title: "Talk about the service, not their mouth", detail: "Meta restricts ads that imply a viewer's health problem. Say 'Whitening, $[price]', not 'Tired of yellow teeth?'." },
    ],
    feed: [
      feed({ hook: "Now welcoming new patients in [your town].", headline: "Book your first visit", primaryText: "Meet Dr. [name] and the team. Your first visit includes an exam, a cleaning and x-rays. We explain each step before we start. Evening and Saturday times.", offer: "a new-patient exam, cleaning and x-ray visit", cta: "Book now", angle: "Says what the visit includes and when it's open. No claims about the viewer's teeth." }),
      feed({ hook: "Saturday appointments, [your town].", headline: "See you this Saturday", primaryText: "Work all week? [Your business] is open Saturdays and two evenings. Book online in a minute. We take [insurance plans].", offer: "Saturday and evening appointments", cta: "Book now", angle: "Hours and insurance are the real blockers. The ad removes both." }),
    ],
    stories: [
      { title: "Meet Dr. [name] (Reel, 20 seconds)", beats: ["0 to 3 s: Dentist waves at the front desk. Text: 'Hi, I'm Dr. [name].'", "3 to 15 s: Walks through the room: 'Here's where you'll sit. Here's what we check.'", "15 to 20 s: 'New patients welcome.' Button: Book now."] },
      { title: "Your first visit (Story, 4 frames)", beats: ["Frame 1: Front desk. Text: 'Check in. 5 minutes.'", "Frame 2: The chair, with a blanket. Text: 'Ask for headphones.'", "Frame 3: X-rays and exam.", "Frame 4: Text: 'Book your first visit.' Button: Book now."] },
    ],
    carousels: [
      { title: "What happens at your first visit", slides: ["Cover: Your first visit, step by step", "Check-in and a short form", "X-rays", "Exam with Dr. [name]", "Cleaning", "Last card: Book online with [Your business]"] },
      { title: "Meet the team", slides: ["Cover: The people you'll see", "Dr. [name], dentist", "[name], hygienist", "[name], front desk", "Last card: New patients welcome"] },
    ],
    captionNotes: ["Lead with new patients, hours or insurance.", "Skip 'Do your teeth hurt?' and before/after smile claims. Meta restricts both.", "Use the dentist's real name. It feels personal."],
    captionSample: "Now welcoming new patients in [your town]. Meet Dr. [name]. Evening and Saturday visits. We take [insurance plans]. Tap Book now.",
    hashtags: ["#[yourtown]dentist", "#newpatients", "#dentalteam", "#familydentist", "#[yourbusiness]"],
    hashtagNote: "Use up to 5 on organic posts. Leave them off ads. Keep tags about your office, not about patient problems.",
    faq: [
      { q: "What are Meta's rules for dental ads on Instagram?", a: "Meta restricts ads that imply a viewer's health condition and before/after images. Talk about the service, the team and the hours. Not the viewer's body." },
      { q: "What should a dentist post on Instagram ads?", a: "The dentist and team, the office and what the first visit includes. Real photos beat stock smiles." },
      { q: "Can dentists show before and after photos in ads?", a: "Meta limits before/after images in health ads. Use them on your site with patient consent. In ads, show the team and the process." },
      { q: "When should a dental office run Instagram ads?", a: "January, when insurance resets, and October to December, when unused benefits run out. Back-to-school checkups also fit." },
    ],
    template: { layout: "announcement", why: "New patients, new hours or Saturday times in big type." },
    demo: { src: "/ads/samples/maple-ad-2.jpg", alt: "Maple Lane Family Dental demo ad: A chipped tooth calls for an emergency dental slot", business: "Maple Lane Family Dental", note: "Maple Lane Family Dental is a demo business, not a real practice. Ozzy made this square ad from its demo website." },
  },
  {
    slug: "med-spas",
    title: "Instagram Ad Examples for Med Spas: Reels, Carousels and Feed Ads",
    h1: "Instagram ad examples for med spas",
    description: "Instagram ad examples for med spas: injector-intro Reels, treatment carousels, 4:5 feed ads, Story scripts and Meta's 18+ and before/after rules. Plus ad sizes.",
    intro: "Med spa clients research on Instagram before they ever call. They want to see the injector, the room and how a treatment works. Ads here sell trust in the person holding the needle.",
    angles: [
      { title: "Lead with the injector", detail: "'Who's doing your injections matters.' A Reel of your licensed injector talking builds that trust." },
      { title: "Explain the treatment in slides", detail: "A carousel of what happens, how long it takes and what to plan for answers the top questions." },
      { title: "Show the room, not the face", detail: "Meta limits before/after images. Show the calm treatment room, the tools and the consult chair." },
      { title: "Sell the consult first", detail: "A free consult is a small step. It fits people still deciding." },
    ],
    feed: [
      feed({ hook: "Who's doing your injections matters.", headline: "Book a free consult", primaryText: "Meet [name], our licensed injector. Your first visit is a consult, not a sales pitch. We talk through goals and options. Then you decide. [Your business], [your town].", offer: "a complimentary consultation", cta: "Book now", angle: "Puts a real, licensed person first and keeps the ask small." }),
      feed({ hook: "Laser season starts in fall, not summer.", headline: "Plan your laser sessions now", primaryText: "Laser hair removal takes several sessions over months. Starting in fall means you're done by summer. [Your business] has fall start dates open. Ask about our package.", offer: "a laser hair removal package", cta: "Book now", angle: "Teaches a timing fact and makes the offer about planning, not the body." }),
    ],
    stories: [
      { title: "Meet your injector (Reel, 15 seconds)", beats: ["0 to 3 s: Injector in the room. Text: '[name], RN, licensed injector.'", "3 to 12 s: 'Here's what a consult looks like.' Shows the chair and the mirror.", "12 to 15 s: 'Book a free consult.' Button: Book now."] },
      { title: "Facial in 3 steps (Story, 3 frames)", beats: ["Frame 1: Cleanse. Text: 'Step 1.'", "Frame 2: Peel or mask. Text: 'Step 2. 20 minutes.'", "Frame 3: Text: 'New-client price.' Button: Book now."] },
    ],
    carousels: [
      { title: "Your first consult, step by step", slides: ["Cover: What happens at a consult", "Meet your injector", "Talk through goals", "Review options and prices", "Leave with a plan, no pressure", "Last card: Book a free consult"] },
      { title: "Microneedling: what to know", slides: ["Cover: Thinking about microneedling?", "How long a session takes", "What to plan for after", "How many sessions people often book", "Last card: Ask us at a free consult"] },
    ],
    captionNotes: ["Name the licensed injector and the medical director.", "Talk about the service and the visit. Skip body words like 'fix your wrinkles'.", "Target 18+. Meta requires it for cosmetic procedure ads."],
    captionSample: "Who's doing your injections matters. Meet [name], our licensed injector at [Your business]. First visit is a free consult. Tap Book now.",
    hashtags: ["#[yourtown]medspa", "#licensedinjector", "#skincare", "#facials", "#[yourbusiness]"],
    hashtagNote: "Five max. Use them on organic Reels and posts. Keep paid ads clean so the tap goes to booking.",
    faq: [
      { q: "What are Meta's rules for med spa ads?", a: "Cosmetic procedure ads must target people 18 and over. Meta also restricts before/after images and wording that points at the viewer's body. Show the space, the team and the process." },
      { q: "Can a med spa use before and after photos on Instagram ads?", a: "Meta restricts them in ads. Keep them on your website with written consent. In ads, show your injector and the room." },
      { q: "What Instagram ad works best for a med spa?", a: "A short Reel of your injector, plus a carousel that explains one treatment. Both work well with a free consult offer." },
      { q: "When should a med spa run Instagram ads?", a: "Before holidays, weddings and summer. Laser hair removal ads fit fall, since sessions take months." },
    ],
    template: { layout: "review", why: "A real client review line with stars. Keep it about the visit, not the body." },
    demo: { src: "/ads/samples/saltwater-ad-5.jpg", alt: "Saltwater Aesthetics demo ad: Three tabs open and still comparing chemical peels?", business: "Saltwater Aesthetics", note: "Saltwater Aesthetics is a demo business, not a real med spa. Ozzy made this square ad from its demo website." },
  },
  {
    slug: "salons",
    title: "Instagram Ad Examples for Hair Salons: Reels, Feed Ads and Stories",
    h1: "Instagram ad examples for salons",
    description: "Instagram ad examples for hair and beauty salons: transformation Reels, stylist carousels, 4:5 feed ads, Story scripts, caption and hashtag notes and ad sizes.",
    intro: "Salon clients already shop on Instagram. They look at a stylist's work before they book. Salon ads here are a stylist's best work, a name and a booking link.",
    angles: [
      { title: "The stylist is the brand", detail: "People book a person, not a salon. Name the stylist in every ad and show their own work." },
      { title: "Transformations in 3 seconds", detail: "A Reel that cuts from before to after in the first seconds wins. Save the process for the middle." },
      { title: "Fill one open chair", detail: "'New stylist chair open Thursdays' is specific. It gives a reason to book this week." },
      { title: "Say the name of the look", detail: "'Ask for the [cut name]' gives people words for what they want. It also makes ads easy to save." },
    ],
    feed: [
      feed({ hook: "Ask for this cut by name.", headline: "Book with [stylist name]", primaryText: "This is the [cut name]. [Stylist name] cuts it every week at [Your business]. It grows out soft and takes 5 minutes to style. Book online for Thursday or Friday.", offer: "a new-client price on a cut", cta: "Book now", angle: "Gives the viewer the words to ask for the look, plus the name of who cuts it." }),
      feed({ hook: "Color fix from box dye? Start with a consult.", headline: "Free color consult", primaryText: "Box dye happens. [Stylist name] fixes it. Book a free color consult at [Your business]. We'll look at your hair, talk options and give you a price before we start.", offer: "a free color consultation", cta: "Book now", angle: "No shame, a clear expert and a free first step for a nervous client." }),
    ],
    stories: [
      { title: "Before to after (Reel, 8 seconds)", beats: ["0 to 1 s: Before, from the back. Text: 'Before.'", "1 to 6 s: Hair flip and reveal. Text: 'Balayage by [stylist name].'", "6 to 8 s: 'Thursdays open.' Button: Book now."] },
      { title: "Chair open (Story, 2 frames)", beats: ["Frame 1: Empty chair. Text: '2 spots open this Thursday.'", "Frame 2: Stylist smiling. Text: 'Book with [stylist name].' Button: Book now."] },
    ],
    carousels: [
      { title: "One stylist's week of work", slides: ["Cover: [Stylist name]'s week", "Monday: lived-in blonde", "Wednesday: short bob", "Friday: curly cut", "Saturday: blowout", "Last card: Book with [stylist name]"] },
      { title: "Which blonde is right for you?", slides: ["Cover: Not all blonde is the same", "Babylights: soft and fine", "Balayage: grows out easy", "Full highlights: bright all over", "Last card: Free color consult"] },
    ],
    captionNotes: ["Tag the stylist and name the service.", "Say when there's an open slot. 'This week' beats 'anytime'.", "Ask clients before you post their hair, and tag them if they agree."],
    captionSample: "Balayage by [stylist name]. Two spots open this Thursday at [Your business] in [your town]. Tap Book now.",
    hashtags: ["#[yourtown]salon", "#[yourtown]hair", "#balayage", "#hairtransformation", "#[stylistname]hair"],
    hashtagNote: "Instagram caps hashtags at 5. Pick the look plus your town on organic posts. In ads, skip them.",
    faq: [
      { q: "What Instagram ads work for salons?", a: "Short transformation Reels and carousels of one stylist's work. Name the stylist and give one open time." },
      { q: "Should a salon run ads for the salon or for each stylist?", a: "Run them for stylists. Clients book a person. One ad per stylist with their own work is easy to test." },
      { q: "Do I need permission to use client photos in salon ads?", a: "Yes. Ask in writing before you use a client's photo in an ad. Many are happy to say yes and get tagged." },
      { q: "What size is a salon Reel ad?", a: "1080 x 1920 px, 9:16. Keep text in the upper middle. The caption and buttons cover the bottom." },
    ],
    template: { layout: "review", why: "A real client review that names the stylist." },
  },
  {
    slug: "restaurants",
    title: "Instagram Ad Examples for Restaurants: Food Reels, Menu Carousels",
    h1: "Instagram ad examples for restaurants",
    description: "Instagram ad examples for restaurants: food Reels, menu carousels, 4:5 dish feed ads, Story scripts for specials, caption and hashtag notes and ad sizes.",
    intro: "People choose where to eat with their eyes. Instagram is where they look. Restaurant ads here are one great dish, the room and a reason to come this week.",
    angles: [
      { title: "One dish per ad", detail: "A close-up of one dish beats a table full of food. Name it and say when you serve it." },
      { title: "Steam, sizzle and pour", detail: "Motion sells food. A 5-second Reel of a sizzle or a pour stops the scroll." },
      { title: "Sell the night, not the menu", detail: "'Your Friday night, sorted' sells the plan. Show the room at its best hour." },
      { title: "Stories for today's special", detail: "Stories feel fresh. Post today's special or tonight's live music as a Story ad near you." },
    ],
    feed: [
      feed({ hook: "This is what's on the specials board tonight.", headline: "[Dish name], tonight only", primaryText: "Chef [name] made [dish name] for tonight. [Short description]. Once it's gone, it's gone. [Your business], [street], [your town].", offer: "a weeknight special", cta: "Get directions", angle: "One dish, one night and a real reason to come today." }),
      feed({ hook: "Your Friday night, sorted.", headline: "Book a table for Friday", primaryText: "Good food. Easy parking. A table waiting for you. [Your business] takes bookings for Friday and Saturday. Tap to reserve in a minute.", offer: "weekend reservations", cta: "Book now", angle: "Sells the plan for Friday and removes the hassle, not just the food." }),
    ],
    stories: [
      { title: "The pour (Reel, 6 seconds)", beats: ["0 to 3 s: Close-up of a sauce pour or a sizzle. No text.", "3 to 5 s: Text: '[Dish name]. Fridays.'", "5 to 6 s: Logo and street. Button: Get directions."] },
      { title: "Tonight's special (Story, 2 frames)", beats: ["Frame 1: The dish on the pass. Text: 'Tonight only.'", "Frame 2: The room. Text: 'Walk-ins welcome till 9.' Button: Get directions."] },
    ],
    carousels: [
      { title: "The menu in 5 dishes", slides: ["Cover: Where to start at [Your business]", "Starter: [dish]", "Main: [dish]", "Main: [dish]", "Dessert: [dish]", "Last card: Book a table"] },
      { title: "Catering trays for the office", slides: ["Cover: Lunch for the office, delivered", "Tray 1: [dish] for 10", "Tray 2: [dish] for 10", "What's included: plates and napkins", "Last card: Order 48 hours ahead"] },
    ],
    captionNotes: ["Name the dish and the day in the first line.", "Add the street or neighborhood so people know it's close.", "Shoot food in daylight or warm light. Real food beats stock."],
    captionSample: "[Dish name], tonight only. Chef [name]'s special at [Your business] on [street]. Walk-ins welcome till 9. Tap for directions.",
    hashtags: ["#[yourtown]eats", "#[yourtown]food", "#[cuisine]food", "#datenight", "#[yourbusiness]"],
    hashtagNote: "Up to 5 per post. Local food tags help organic posts get found. Leave them off ads so taps go to directions or booking.",
    faq: [
      { q: "What Instagram ads work for restaurants?", a: "Short food Reels and single-dish photos. Pair each with one reason to come: a special, a night or a booking link." },
      { q: "Should restaurants use Stories or Reels for ads?", a: "Both. Stories fit today's special. Reels fit dishes you serve every week. Test each with the same dish." },
      { q: "Can a restaurant ad show alcohol on Instagram?", a: "Yes, with limits. Meta requires alcohol ads to target people of legal drinking age where they live. Check local rules too." },
      { q: "What photo size should a restaurant use on Instagram ads?", a: "1080 x 1350 px (4:5) for feed. 1080 x 1920 px for Stories and Reels. Fill the frame with the dish." },
    ],
    template: { layout: "announcement", why: "Tonight's special, a holiday menu or an event date." },
  },
  {
    slug: "real-estate-agents",
    title: "Instagram Ad Examples for Real Estate Agents: Listing Reels and Carousels",
    h1: "Instagram ad examples for real estate agents",
    description: "Instagram ad examples for realtors: listing tour Reels, home carousels, 4:5 feed ads, Story scripts and Meta's Housing category rules. Plus Instagram ad sizes.",
    intro: "Buyers browse homes on Instagram for fun. Sellers watch agents who seem to know the area. Real estate ads here are home tours, local know-how and the agent on camera.",
    angles: [
      { title: "Tour, don't list", detail: "A 30-second walk-through Reel beats a list of bedrooms. Start at the best room, not the front door." },
      { title: "The agent on camera", detail: "Sellers pick an agent they feel they know. A short talk-to-camera ad builds that." },
      { title: "Teach the area", detail: "'3 coffee shops in [neighborhood]' gets saved. It shows you know the place." },
      { title: "Follow Housing rules", detail: "Meta's Housing category removes age, gender and ZIP targeting. Let the photos and area names find the right people." },
    ],
    feed: [
      feed({ hook: "Just listed in [neighborhood].", headline: "Tour it this Saturday", primaryText: "[Beds] beds, [baths] baths and a yard with shade. Open house Saturday, 1 to 3 p.m. Swipe for the kitchen. [Your name], [Your business].", offer: "an open house invitation", cta: "Learn more", angle: "The listing photo carries it. The open house gives a time to show up." }),
      feed({ hook: "What's your home worth in today's market?", headline: "Free home value estimate", primaryText: "Online guesses miss what's inside. I'll walk your home and give you a value based on real sales near you. No pressure to list. [Your name], [Your business].", offer: "a free home value estimate", cta: "Learn more", angle: "A clear question for sellers and a no-pressure first step." }),
    ],
    stories: [
      { title: "Home tour (Reel, 30 seconds)", beats: ["0 to 3 s: Open on the best room. Text: 'Just listed, [neighborhood].'", "3 to 25 s: Walk through kitchen, living room and yard.", "25 to 30 s: Agent to camera: 'Open house Saturday.' Button: Learn more."] },
      { title: "Market minute (Story, 3 frames)", beats: ["Frame 1: Agent selfie. Text: 'What sold near you this month.'", "Frame 2: One recent sale (with permission).", "Frame 3: Text: 'Free home value estimate.' Button: Learn more."] },
    ],
    carousels: [
      { title: "Listing in 6 photos", slides: ["Cover: Just listed, [neighborhood]", "Kitchen", "Living room", "Main bedroom", "Yard", "Last card: Open house Saturday"] },
      { title: "5 things first-time buyers ask me", slides: ["Cover: First-time buyer? Start here.", "How much do I need saved?", "What does pre-approval mean?", "How long does it take?", "What do I pay at closing?", "Last card: Get my first-time buyer guide"] },
    ],
    captionNotes: ["Lead with the neighborhood and the hook.", "Follow fair housing wording. Describe the home, not who should live there.", "Add your license info where your state requires it."],
    captionSample: "Just listed in [neighborhood]. [Beds] beds, a shady yard and a kitchen you'll want to cook in. Open house Saturday, 1 to 3. Tap Learn more.",
    hashtags: ["#[yourtown]realestate", "#justlisted", "#[neighborhood]homes", "#openhouse", "#[yourname]realtor"],
    hashtagNote: "Instagram allows 5. Use them on organic listing posts. Ads in the Housing category work better with no tags.",
    faq: [
      { q: "What are Meta's rules for real estate ads on Instagram?", a: "Real estate ads run in Meta's Housing special ad category. You can't target by age, gender or ZIP code, and the location radius must be wider. Fair housing wording rules apply too." },
      { q: "What Instagram ad works best for realtors?", a: "Home tour Reels for listings and agent-on-camera ads for sellers. Carousels work well for a listing's best rooms." },
      { q: "Can I run ads for a listing that isn't mine?", a: "Only with the listing agent's and seller's OK, and your broker's rules. Most agents advertise their own listings." },
      { q: "How long should a real estate Reel be?", a: "15 to 30 seconds is enough. Open on the best room and end with the open house time or your offer." },
    ],
    template: { layout: "photo-headline", why: "A listing photo with 'Just listed' or 'Open house' across the bottom." },
  },
  {
    slug: "chiropractors",
    title: "Instagram Ad Examples for Chiropractors: First-Visit Reels and Feed Ads",
    h1: "Instagram ad examples for chiropractors",
    description: "Instagram ad examples for chiropractors: first-visit Reels, 4:5 feed ads, Story scripts, carousel ideas and Meta's rules on health claims. Plus Instagram ad sizes.",
    intro: "New patients wonder what a chiropractor will do to them. Instagram can show it. Chiropractic ads here show the doctor, the room and the first visit, so nothing feels like a surprise.",
    angles: [
      { title: "Show the first visit", detail: "A Reel of check-in, the talk and the exam answers the big unknown. Fear of the unknown keeps people away." },
      { title: "Speak to a lifestyle", detail: "'Desk job, weekend golf, or both?' names a life, not a pain. It stays inside Meta's health rules." },
      { title: "Let the doctor talk", detail: "A friendly doctor explaining one thing builds trust fast. Keep it under 20 seconds." },
      { title: "Make booking easy", detail: "'Same-week visits, book online' is a strong line. Booking links beat long explanations." },
    ],
    feed: [
      feed({ hook: "Desk job, weekend golf, or both?", headline: "New patient visits this week", primaryText: "Dr. [name] sees new patients at [Your business] in [your town]. Your first visit starts with a talk and an exam. We explain everything before we start. Book online.", offer: "a new-patient consultation and exam", cta: "Book now", angle: "Names a lifestyle, not a symptom, and explains the visit up front." }),
      feed({ hook: "What happens at a first chiropractic visit?", headline: "See the first visit", primaryText: "Swipe to see it. You check in. You talk with Dr. [name]. You get an exam. Then you decide on care. [Your business] has same-week times.", offer: "a first visit price", cta: "Book now", angle: "Turns the unknown into simple steps. The viewer sees there's no surprise." }),
    ],
    stories: [
      { title: "Meet Dr. [name] (Reel, 15 seconds)", beats: ["0 to 3 s: Doctor at the front desk. Text: 'Hi, I'm Dr. [name].'", "3 to 12 s: 'At your first visit we talk first. Then an exam.'", "12 to 15 s: 'Same-week times.' Button: Book now."] },
      { title: "Clinic tour (Story, 3 frames)", beats: ["Frame 1: Front door. Text: 'Free parking out front.'", "Frame 2: Treatment room.", "Frame 3: Text: 'New patients welcome.' Button: Book now."] },
    ],
    carousels: [
      { title: "Your first visit in 4 steps", slides: ["Cover: Your first chiropractic visit", "Step 1: Check in and a short form", "Step 2: Talk with Dr. [name]", "Step 3: Exam", "Step 4: Your care plan, explained", "Last card: Book online"] },
      { title: "Who we see every week", slides: ["Cover: Who comes to [Your business]?", "Desk workers", "Weekend athletes", "New parents", "Last card: Same-week visits"] },
    ],
    captionNotes: ["Lead with new patients or same-week times.", "Skip 'Is your back killing you?'. Meta restricts lines that imply a viewer's health condition.", "Don't claim to fix medical conditions. List the services."],
    captionSample: "New patient visits this week at [Your business] in [your town]. Meet Dr. [name]. We explain everything first. Tap Book now.",
    hashtags: ["#[yourtown]chiropractor", "#chiropractic", "#newpatients", "#[yourtown]wellness", "#[yourbusiness]"],
    hashtagNote: "Five per post. Use them on organic Reels. Paid ads work better with no tags pulling people away.",
    faq: [
      { q: "What are Meta's rules for chiropractic ads?", a: "Meta restricts ads that imply a viewer's health condition, like 'Is your back killing you?'. It also restricts claims to fix medical conditions. State your services, not outcomes." },
      { q: "What should a chiropractor post in Instagram ads?", a: "The doctor, the clinic and what the first visit includes. A short Reel of the doctor talking works well." },
      { q: "Do chiropractors need video for Instagram ads?", a: "No, but it helps. Start with one 15-second Reel of the doctor saying hello. Add a 4:5 photo ad with the same offer." },
      { q: "When should chiropractors run Instagram ads?", a: "January is busy, after holiday travel and new fitness goals. The start of sports seasons is another good time." },
    ],
    template: { layout: "announcement", why: "New patients or same-week times in big type." },
  },
  {
    slug: "gyms",
    title: "Instagram Ad Examples for Gyms: Class Reels, Challenge Ads and Stories",
    h1: "Instagram ad examples for gyms",
    description: "Instagram ad examples for gyms: class Reels, 4:5 challenge feed ads, Story scripts, carousel ideas and Meta's rules on body claims. Plus Instagram ad sizes.",
    intro: "People don't join a gym for the machines. They join for the people and the plan. Gym ads on Instagram show real classes, real coaches and a clear start date.",
    angles: [
      { title: "Show a real class", detail: "Fifteen seconds of a real class with music sells the feeling. Ask members before you film." },
      { title: "Put a start date in the ad", detail: "'Starts Monday' beats 'join anytime'. A date gives people a reason to act." },
      { title: "Meet the coach", detail: "New people fear feeling lost. A coach saying 'I'll show you everything' fixes that." },
      { title: "Sell the class, not the body", detail: "Meta rejects body-shaming and 'Lose 20 lbs' claims. Sell the class, the coach and the date." },
    ],
    feed: [
      feed({ hook: "Starts Monday: a 6-week strength class.", headline: "Join the 6-week class", primaryText: "Coached classes, 3 times a week. Coach [name] shows you every move. New people welcome. [Your business], [your town]. Spots close Friday.", offer: "a challenge start date with a set price", cta: "Sign up", angle: "A start date and a real coach. No body claims, so it stays within Meta's rules." }),
      feed({ hook: "Try a class free. No contract.", headline: "Your first class is free", primaryText: "Not sure a gym is for you? Come try one class at [Your business]. Coach [name] will show you around. No contract to sign. Pick a time online.", offer: "a free first class", cta: "Book now", angle: "Lowers the risk to zero and puts a friendly coach in front." }),
    ],
    stories: [
      { title: "Class in 15 seconds (Reel)", beats: ["0 to 3 s: Class warming up, music on. Text: '6 a.m. at [Your business].'", "3 to 12 s: Fast cuts of moves, high fives, the coach cheering.", "12 to 15 s: Text: 'First class free.' Button: Book now."] },
      { title: "Coach intro (Story, 3 frames)", beats: ["Frame 1: Coach waves. Text: 'I'm Coach [name].'", "Frame 2: Text: 'New? I'll show you every move.'", "Frame 3: Text: 'Starts Monday.' Button: Sign up."] },
    ],
    carousels: [
      { title: "Your first week at [Your business]", slides: ["Cover: Your first week, planned", "Day 1: Meet your coach", "Day 2: First class", "Day 4: Second class", "Day 6: Check-in with your coach", "Last card: First class free"] },
      { title: "Class schedule at a glance", slides: ["Cover: Find your class time", "Mornings: [times]", "Lunch: [times]", "Evenings: [times]", "Weekends: [times]", "Last card: Book a free class"] },
    ],
    captionNotes: ["Lead with the start date or the free class.", "Show real members only with their OK.", "Skip weight-loss numbers and before/after bodies. Meta rejects them."],
    captionSample: "Starts Monday: a 6-week strength class at [Your business]. Coach [name] shows you every move. Spots close Friday. Tap Sign up.",
    hashtags: ["#[yourtown]gym", "#[yourtown]fitness", "#groupfitness", "#strengthclass", "#[yourbusiness]"],
    hashtagNote: "Five max per post. Use them on organic class Reels. Keep paid ads tag-free so taps go to sign-up.",
    faq: [
      { q: "What are Meta's rules for gym ads?", a: "Meta rejects ads that shame bodies or imply health claims like 'Lose 20 lbs'. Before/after body photos are restricted too. Sell the class, the coach and the start date." },
      { q: "What Instagram ad works best for gyms?", a: "A real class Reel with a free first class offer. A start-date challenge ad works well in January and late summer." },
      { q: "Can I show members in gym ads?", a: "Yes, with their OK. Get written permission before you use anyone's face or video in an ad." },
      { q: "When should gyms run Instagram ads?", a: "Late December into January, late summer and the weeks before summer. Set a start date that lands in that window." },
    ],
    template: { layout: "offer", why: "A free first class or a challenge start date." },
  },
];

export const IG_SLUGS: readonly string[] = IG_TRADES.map((t) => t.slug);

export const instagramPath = (slug: string) => `/ad-examples/${slug}/instagram`;
/** The Instagram page for a trade, if one exists (hub and Facebook pages link to it). */
export function instagramPathFor(slug: string): string | null {
  return IG_SLUGS.includes(slug) ? instagramPath(slug) : null;
}

export interface IgTradePage extends IgTradeContent {
  industry: Industry;
  path: string;
  hubPath: string;
  /** Ad-policy note from the trade playbook. */
  policy?: string;
  /** Links every page renders (hub first). */
  links: Array<{ href: string; label: string }>;
}

export function igTradePage(slug: string): IgTradePage | null {
  const c = IG_TRADES.find((t) => t.slug === slug);
  const industry = getIndustry(slug);
  if (!c || !industry) return null;
  const hubPath = `/ad-examples/${slug}`;
  const pb = playbook(slug);
  return {
    ...c, industry, path: instagramPath(slug), hubPath,
    ...(pb?.note ? { policy: pb.note } : {}),
    links: [
      { href: hubPath, label: `All ${industry.singular} ad examples` },
      { href: "/ad-examples/platform/instagram", label: "Instagram ad examples" },
      { href: "/tools/ad-size-guide", label: "Ad size guide" },
    ],
  };
}

/** Every string the page body renders from data (for the sibling-difference test). */
export function igBodyStrings(p: IgTradePage): string[] {
  return [
    p.h1, p.intro,
    ...p.angles.flatMap((a) => [a.title, a.detail]),
    ...p.feed.flatMap((a) => [a.hook, a.headline, a.primaryText, a.cta, a.angle]),
    ...p.stories.flatMap((s) => [s.title, ...s.beats]),
    ...p.carousels.flatMap((c) => [c.title, ...c.slides]),
    ...p.captionNotes, p.captionSample, ...p.hashtags, p.hashtagNote,
    ...IG_SPECS.flatMap((s) => [s.format, s.size, s.note]),
    ...p.faq.flatMap((f) => [f.q, f.a]),
    p.template.why, ...(p.demo ? [p.demo.note] : []), ...(p.policy ? [p.policy] : []),
  ];
}
