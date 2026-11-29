// /seasonal/<season>/<trade> pages: hand-written seasonal ad plans for one trade in one season (angles, offers, timing,
// 5 example ad concepts). Pure TS. Only combos with substantively different content get a page. Example ads use
// placeholders ([Your business], [your town]), never real or invented business names.
import { getIndustry, type Industry } from "../ads/industries";
import type { SampleAd } from "./industry-examples";
import { season, type SeasonDef, type SeasonKey } from "./trade-playbooks";

export interface SeasonalTradeContent {
  season: SeasonKey;
  trade: string;
  title: string;
  h1: string;
  description: string;
  intro: string;
  angles: Array<{ title: string; detail: string }>;
  offers: string[];
  /** When to start running, step by step. */
  timing: Array<{ when: string; what: string }>;
  concepts: SampleAd[];
  avoid: string[];
  faq: Array<{ q: string; a: string }>;
  demo?: { src: string; alt: string; note: string };
}

const ad = (n: number, a: Omit<SampleAd, "business" | "city">): SampleAd => ({ business: `Ad concept ${n}`, city: "[your town]", ...a });

export const SEASONAL_TRADES: readonly SeasonalTradeContent[] = [
  {
    season: "summer", trade: "hvac",
    title: "HVAC Ads for Summer: 5 AC Ad Ideas, Offers and When to Start",
    h1: "Summer HVAC ads: what to run and when",
    description: "Summer ad ideas for HVAC companies: AC tune-up ads before the heat, a heat-wave repair ad, hot-upstairs and replacement ads, offer ideas and a start-date plan.",
    intro: "Summer HVAC ads have two jobs. Before the heat, fill the calendar with tune-ups. During a heat wave, catch the people whose AC just quit. Run them as two different ads.",
    angles: [
      { title: "Tune-ups before the first hot week", detail: "People book tune-ups when they still feel calm. That window closes the first week it hits 90." },
      { title: "The heat-wave switch", detail: "Build a no-AC repair ad now. Keep it paused. Turn it on when the forecast turns hot." },
      { title: "The upstairs that never cools", detail: "Hot bedrooms are a comfort problem, not an emergency. It's a good lead-in to ductless or zoning quotes." },
      { title: "The old system, one more summer?", detail: "Owners of 15-year-old systems wonder if it will last. A free replacement quote with options answers that." },
    ],
    offers: ["A set AC tune-up price, booked online", "Priority repair times for maintenance plan members", "A free in-home replacement quote with options in writing", "A ductless quote for the room that won't cool"],
    timing: [
      { when: "4 weeks before your first hot week", what: "Start tune-up ads. In the South that's often April. Further north, May." },
      { when: "Before Memorial Day", what: "Build the no-AC repair ad with a call button. Leave it paused." },
      { when: "When the forecast turns hot", what: "Switch the repair ad on. Pause it when your board is full." },
      { when: "July to August", what: "Run replacement and hot-upstairs ads to past customers and site visitors." },
      { when: "Late August", what: "Swap to fall furnace tune-ups." },
    ],
    concepts: [
      ad(1, { hook: "A tune-up now costs less than a repair in July.", headline: "AC tune-up, [price]", primaryText: "Beat the rush. [Your business] checks your coils, filter, drain line and parts that wear out. Book online for a time this month in [your town].", offer: "a set AC tune-up price", cta: "Book now", angle: "Calm, planned and priced. It catches people before the heat makes them panic." }),
      ad(2, { hook: "AC blowing warm air?", headline: "Same-day AC repair", primaryText: "We have repair times today in [your town]. Our tech tells you the price before any work starts. [Your business]. Tap to call.", offer: "same-day repair times while they last", cta: "Call now", angle: "The heat-wave ad. Short and urgent, with a call button. Only run it when you have the techs." }),
      ad(3, { hook: "Upstairs bedroom still 80 at night?", headline: "Fix the room that won't cool", primaryText: "Some rooms never get enough air. A ductless unit or zoning can fix that. [Your business] gives free in-home quotes in [your town].", offer: "a free ductless quote", cta: "Get quote", angle: "Names a comfort problem most two-story homes know, without fear." }),
      ad(4, { hook: "Is your AC older than 15 years?", headline: "Free replacement quote", primaryText: "Repair or replace? Get a free in-home quote with 3 options in writing. No pressure, no same-day push. [Your business], [your town].", offer: "a free in-home replacement quote", cta: "Get quote", angle: "Gives older-system owners a calm way to plan instead of waiting for a breakdown." }),
      ad(5, { hook: "Skip the line when it's 100 out.", headline: "Join our maintenance plan", primaryText: "Plan members get two tune-ups a year and first pick of repair times. When the heat hits, you're at the front. [Your business].", offer: "a maintenance plan with priority scheduling", cta: "Sign up", angle: "Sells priority, which matters most in summer, and builds repeat work." }),
    ],
    avoid: ["Heat stroke scare lines.", "Fake 'only 2 slots left' countdowns.", "Rebate claims you can't name a program for."],
    faq: [
      { q: "When should HVAC companies start summer ads?", a: "Start tune-up ads about 4 weeks before your first hot week. Have the repair ad built before Memorial Day so you can switch it on fast." },
      { q: "What is a good summer offer for HVAC?", a: "A set tune-up price, or priority repair times for plan members. Both give a reason to act before the heat." },
      { q: "Should I run AC repair ads all summer?", a: "Only when you have techs free. Turn the repair ad on during heat waves and pause it when your schedule is full." },
    ],
    demo: { src: "/ads/samples/coldfront-ad-2.jpg", alt: "Coldfront Heating & Air demo ad: Does warm air mean it's time for AC repair?", note: "Coldfront Heating & Air is a demo business, not a real company. Ozzy made this ad from its demo website." },
  },
  {
    season: "winter", trade: "hvac",
    title: "HVAC Ads for Winter: Furnace and Heat Pump Ad Ideas and Timing",
    h1: "Winter HVAC ads: furnace, heat pump and no-heat ads",
    description: "Winter ad ideas for HVAC companies: furnace safety checks, a no-heat ad for the first freeze, heat pump and holiday-guest ads, winter offers and a start-date plan.",
    intro: "Winter HVAC ads are about the first cold night. Sell furnace checks in the fall. Have a no-heat ad ready for the freeze. Then help people with heat pumps that struggle in the cold.",
    angles: [
      { title: "The furnace safety check", detail: "A furnace that sat all summer needs a look. Lead with the safety check and a working CO alarm." },
      { title: "The first-freeze switch", detail: "Build a no-heat ad with a call button. Turn it on the night the forecast drops below freezing." },
      { title: "Heat pumps in the cold", detail: "Many owners don't know why the heat pump runs all day in January. A short tech video explains it and books a visit." },
      { title: "Before the family comes", detail: "Holiday guests mean a full house. A heater check before Thanksgiving is an easy yes." },
    ],
    offers: ["A furnace safety check price", "An upfront diagnostic fee for no-heat calls", "A heat pump check for cold-weather problems", "A free quote on a new furnace or heat pump"],
    timing: [
      { when: "Early October", what: "Start furnace safety check ads, before the first cold night." },
      { when: "Early November", what: "Add the 'before the family comes' ad for Thanksgiving." },
      { when: "When the forecast drops below freezing", what: "Switch on the no-heat ad. Pause it when the board is full." },
      { when: "January to February", what: "Run heat pump help and replacement quote ads to past customers." },
      { when: "Late February", what: "Swap to spring AC tune-ups." },
    ],
    concepts: [
      ad(1, { hook: "Your furnace sat all summer.", headline: "Furnace safety check, [price]", primaryText: "Get it checked before the first cold night. Our tech tests the burners, the flue and your CO alarm. [Your business], [your town]. Book online.", offer: "a furnace safety check price", cta: "Book now", angle: "A clear, calm reason to book now, with a safety check people value." }),
      ad(2, { hook: "No heat tonight?", headline: "No-heat repair, today", primaryText: "We have techs out tonight in [your town]. You hear the diagnostic fee before we come. [Your business]. Tap to call.", offer: "an upfront diagnostic fee", cta: "Call now", angle: "The freeze-night ad. Short, local and honest about cost." }),
      ad(3, { hook: "Heat pump running all day in January?", headline: "Book a heat pump check", primaryText: "In deep cold, a heat pump works harder and may use backup heat. Our tech checks if yours is set up right. [Your business].", offer: "a heat pump check", cta: "Book now", angle: "Answers a real winter question and turns it into a visit." }),
      ad(4, { hook: "The family arrives Thursday.", headline: "Heater check before guests", primaryText: "A full house is no time for a cold one. Book a heater check this week. [Your business] has times before Thanksgiving in [your town].", offer: "a pre-holiday heater check", cta: "Book now", angle: "Ties the offer to a date the viewer already has on the calendar." }),
      ad(5, { hook: "Your furnace worked last spring. Will it in January?", headline: "Free furnace quote", primaryText: "Old furnace? Get a free quote with options in writing. If you need it, ask about financing. [Your business], licensed in [your town].", offer: "a free in-home furnace quote", cta: "Get quote", angle: "Gives older-system owners a calm plan. Mentions financing only as a question." }),
    ],
    avoid: ["Carbon monoxide scare stories.", "Same-day promises on freeze nights you can't staff.", "Financing lines if you don't offer it."],
    faq: [
      { q: "When should HVAC companies start winter ads?", a: "Start furnace check ads in early October. Have the no-heat ad built before the first freeze so you can switch it on fast." },
      { q: "What should a winter HVAC ad say?", a: "One thing per ad: a safety check, no-heat help or a heat pump check. Say the price rule and your town." },
      { q: "Do heat pump ads work in winter?", a: "Yes, for owners who see high bills or a unit that runs all day. A short tech video that explains why works well." },
    ],
    demo: { src: "/ads/samples/coldfront-ad-3.jpg", alt: "Coldfront Heating & Air demo ad: Dinnertime is no time for a furnace breakdown", note: "Coldfront Heating & Air is a demo business, not a real company. Ozzy made this ad from its demo website." },
  },
  {
    season: "storm-season", trade: "roofers",
    title: "Roofing Ads After a Storm: Storm Damage Ad Ideas and Timing",
    h1: "Roofing ads after a storm",
    description: "Storm season ad ideas for roofers: free inspection ads after hail and wind, what-to-do-first ads, local crew proof, honest offers and when to switch them on and off.",
    intro: "After a storm, homeowners get a flood of door knockers. Your ads need to feel calm and local, not pushy. Show you're the crew down the road, and offer a free look with photos.",
    angles: [
      { title: "The free look, with photos", detail: "Most people can't see their roof. Photos of what you find let them decide for themselves." },
      { title: "What to do first", detail: "A short 'first 48 hours' ad builds trust: take photos, tarp leaks, call your insurer. Then call us." },
      { title: "The local crew, not a storm chaser", detail: "Show your office, your trucks and your license. Say how long you've worked in the area." },
      { title: "The street you just fixed", detail: "'Just finished on [street]' proves you're nearby. Ask the homeowner first." },
    ],
    offers: ["A free roof inspection with photos you keep", "A free tarp for active leaks (only if you do this)", "A written estimate you can share with your insurer", "A free gutter check with any inspection"],
    timing: [
      { when: "Before the season (February)", what: "Build the storm ads and get them approved. Have photos and copy ready." },
      { when: "The day after a storm", what: "Switch on the free inspection ad for the towns that got hit." },
      { when: "1 to 3 weeks after", what: "Run the 'what to do first' and local crew ads. Show jobs you finish." },
      { when: "When calls slow", what: "Pause storm ads. Run your normal inspection ad." },
      { when: "Fall", what: "Run 'fix it before snow' ads for repairs that are still waiting." },
    ],
    concepts: [
      ad(1, { hook: "Hail hit [your town] last night.", headline: "Free roof inspection", primaryText: "Not sure if your roof took damage? [Your business] will check it for free and send you photos of what we find. Local, licensed and insured.", offer: "a free roof inspection with photos", cta: "Get quote", angle: "Names the storm and town, then offers a calm first step." }),
      ad(2, { hook: "Storm damage? Do these 3 things first.", headline: "What to do after a storm", primaryText: "1. Take photos of any damage. 2. Cover active leaks with a tarp. 3. Call your insurer. Then call [Your business] for a free inspection.", offer: "a free inspection", cta: "Learn more", angle: "Helps first, sells second. It builds trust when people feel rushed." }),
      ad(3, { hook: "We're not here for one storm.", headline: "Your local roofer since [year]", primaryText: "Our office is on [street] in [your town]. We'll be here next year too. Free inspection with photos after any storm. License #[number].", offer: "a free inspection", cta: "Get quote", angle: "Sets you apart from out-of-town crews without naming or bashing anyone." }),
      ad(4, { hook: "Water spot on the ceiling since the storm?", headline: "Leak help this week", primaryText: "A small stain can mean more damage above it. [Your business] can tarp it and inspect the roof this week in [your town].", offer: "leak help and an inspection", cta: "Call now", angle: "For active leaks, a call button and a this-week promise you can keep." }),
      ad(5, { hook: "Just finished on [street].", headline: "Your neighbor's new roof", primaryText: "Storm damage last month. New roof this week. Want us to look at yours? Free inspection with photos. [Your business], [your town].", offer: "a free inspection with photos", cta: "Get quote", angle: "A real local job proves you're nearby. Get the homeowner's OK first." }),
    ],
    avoid: ["Promises that insurance will pay. Let the homeowner decide.", "Scare lines about roofs caving in.", "Ads in towns the storm missed."],
    faq: [
      { q: "When should roofers run storm damage ads?", a: "Have them built before the season. Switch them on the day after a storm hits your area. Pause them when calls slow." },
      { q: "Can a roofing ad say insurance will pay?", a: "No. Never promise insurance will cover it. Say you'll document the damage with photos, and let the homeowner and insurer decide." },
      { q: "What makes a storm roofing ad stand out?", a: "Feeling local and calm. Show your office, license and nearby jobs. Offer a free look with photos." },
    ],
    demo: { src: "/ads/samples/ridgeback-ad-3.jpg", alt: "Ridgeback Roofing demo ad: After the storm, book a free roof inspection", note: "Ridgeback Roofing is a demo business, not a real company. Ozzy made this ad from its demo website." },
  },
  {
    season: "spring", trade: "landscapers",
    title: "Spring Landscaping Ads: Cleanup, Lawn Plan and Patio Ad Ideas",
    h1: "Spring ads for landscapers",
    description: "Spring ad ideas for landscapers and lawn care: cleanup ads, weekly plan sign-ups, patio and design ads, mulch offers and when to start in the South and North.",
    intro: "Spring is when lawn care is won or lost. People pick a crew for the whole year in a few weeks. Start before the grass grows, and fill your routes street by street.",
    angles: [
      { title: "Book before the first mow", detail: "Most people choose a lawn crew once a year. Be in front of them before the first mow." },
      { title: "Fill the street you already serve", detail: "'We're on your street every Tuesday' is a real offer. Tight routes save you time." },
      { title: "The patio by summer", detail: "Design and hardscape jobs book in spring for summer. Show a finished patio and a consult date." },
      { title: "The fresh bed refresh", detail: "Mulch and edging are small, fast and very visible. It's a good first job with new clients." },
    ],
    offers: ["A spring cleanup flat price by yard size", "A first mow price with a weekly plan", "A free design consult for patios and beds", "A mulch and edging price per bed"],
    timing: [
      { when: "Mid-February (South) or early March (North)", what: "Start spring cleanup and weekly plan ads." },
      { when: "2 weeks before the first mow", what: "Push the weekly plan hard. This is when people decide." },
      { when: "March to April", what: "Run patio and design consult ads for summer installs." },
      { when: "When routes fill", what: "Switch to ads for the streets near your routes only." },
      { when: "Late May", what: "Pause sign-up ads. Shift to summer care and fall cleanup later." },
    ],
    concepts: [
      ad(1, { hook: "Spring cleanup slots are filling on your street.", headline: "Spring cleanup, from [price]", primaryText: "Leaves out. Beds edged. Lawn ready to grow. [Your business] does flat-price spring cleanups in [your town]. Book your date before the first mow.", offer: "a spring cleanup flat price", cta: "Get quote", angle: "Clear price, clear result and a reason to book now." }),
      ad(2, { hook: "Your weekends belong to you, not the lawn.", headline: "Weekly mowing plan", primaryText: "Same crew, same day, every week. [Your business] mows, edges and blows in [your town]. Sign up now and your first mow is [price].", offer: "a first mow price with a weekly plan", cta: "Sign up", angle: "Sells free time, then makes the first step cheap." }),
      ad(3, { hook: "We're on [street] every Tuesday.", headline: "Join your neighbors", primaryText: "Our crew already mows [number] yards near you. Add yours to the route. Same day, set price. [Your business].", offer: "a weekly plan on your street", cta: "Get quote", angle: "Neighbors as proof, and route density as the hook." }),
      ad(4, { hook: "The patio you keep picturing, built by summer.", headline: "Free design consult", primaryText: "Spring is when we plan summer builds. Book a free design consult with [Your business]. We'll sketch it, price it and give you a start date.", offer: "a free design consult", cta: "Get quote", angle: "Ties the big job to a date: summer. Spring is the time to plan." }),
      ad(5, { hook: "Fresh mulch makes the whole yard look new.", headline: "Mulch and edging, per bed", primaryText: "Dark mulch. Sharp edges. Done in one visit. [Your business] has spring times open in [your town]. See the price per bed on our site.", offer: "a mulch and edging price per bed", cta: "Book now", angle: "Small, visible and fast. A good first job that turns into a plan." }),
    ],
    avoid: ["Booking more routes than your crew can handle.", "Weed killer claims you can't back up.", "Stock photos of yards you didn't do."],
    faq: [
      { q: "When should landscapers start spring ads?", a: "Mid-February in the South and early March up north. Start about 2 weeks before people think about the first mow." },
      { q: "What is the best spring offer for lawn care?", a: "A first mow price with a weekly plan. Or a flat-price spring cleanup that leads into one." },
      { q: "Should landscapers run ads for big design jobs in spring?", a: "Yes. Spring is when people plan summer patios and beds. Offer a free design consult with a start date." },
    ],
    demo: { src: "/ads/samples/fernwood-ad-1.jpg", alt: "Fernwood Yard & Garden demo ad: I'd rather sit outside than mow again", note: "Fernwood Yard & Garden is a demo business, not a real company. Ozzy made this ad from its demo website." },
  },
  {
    season: "holiday-season", trade: "cleaning-services",
    title: "Holiday Cleaning Ads: Pre-Guest and Post-Party Cleaning Ad Ideas",
    h1: "Holiday season ads for cleaning services",
    description: "Holiday ad ideas for house cleaning businesses: pre-guest deep cleans, post-party cleans, oven and fridge add-ons, gift cards, booking cutoffs and when to start.",
    intro: "In the holidays, people clean for guests. The ask is simple: a clean home by a date. Holiday cleaning ads sell the date, not just the clean.",
    angles: [
      { title: "Clean by a date", detail: "'Clean before Thanksgiving' is a deadline people feel. Put the last booking date in the ad." },
      { title: "The day after the party", detail: "Nobody wants to scrub on New Year's Day. A post-party clean is an easy sell." },
      { title: "The oven and the fridge", detail: "Guests see the kitchen. Oven, fridge and inside-window add-ons fit this season." },
      { title: "A clean home as a gift", detail: "A cleaning gift card fits new parents and busy friends. It sells well in December." },
    ],
    offers: ["A pre-guest deep clean, priced by home size", "A day-after party clean", "Oven and fridge add-ons", "A gift card for a deep clean"],
    timing: [
      { when: "Early November", what: "Start pre-Thanksgiving clean ads. The week before fills first." },
      { when: "Mid-November", what: "Add oven and fridge add-on ads." },
      { when: "Early December", what: "Start gift card ads and pre-Christmas cleans." },
      { when: "Mid-December", what: "Post-party and New Year's Day clean ads." },
      { when: "When a date fills", what: "Change the ad to the next open date." },
    ],
    concepts: [
      ad(1, { hook: "Guests arrive in 2 weeks.", headline: "Book a pre-guest deep clean", primaryText: "Kitchen, bathrooms and floors, done. [Your business] has times before Thanksgiving in [your town]. Price by home size. Last booking date: [date].", offer: "a pre-guest deep clean", cta: "Get quote", angle: "A real deadline the viewer already feels, and a clear cutoff." }),
      ad(2, { hook: "When did you last clean the oven?", headline: "Add oven and fridge cleaning", primaryText: "Your guests will see the kitchen. Add an oven and fridge clean to any visit this month. [Your business], [your town].", offer: "oven and fridge add-ons", cta: "Book now", angle: "A small add-on with a strong reason to buy now." }),
      ad(3, { hook: "Party tonight. Clean house tomorrow.", headline: "Day-after party clean", primaryText: "Skip the mess on New Year's Day. [Your business] comes the day after and resets your home. Book your date now.", offer: "a day-after party clean", cta: "Book now", angle: "Sells the morning after. It's a moment everyone pictures." }),
      ad(4, { hook: "The gift busy friends will use.", headline: "Give a deep clean", primaryText: "A gift card for a deep clean from [Your business]. For new parents, busy friends or your mom. Buy online and print it.", offer: "a gift card for a deep clean", cta: "Shop now", angle: "Moves the buyer from the homeowner to the gift giver. A new crowd for December." }),
      ad(5, { hook: "Only [number] times left before Christmas.", headline: "Book your holiday clean", primaryText: "Our December dates fill fast. [Your business] has [number] times left before Christmas in [your town]. Pick yours online.", offer: "pre-Christmas cleans", cta: "Book now", angle: "A real count of open times, updated as they fill. Never a fake one." }),
    ],
    avoid: ["Fake 'only 2 spots left' counts. Use the real number.", "Prices that leave out home size.", "Taking more bookings than your team can clean."],
    faq: [
      { q: "When should cleaning businesses start holiday ads?", a: "Early November for Thanksgiving cleans. Early December for gift cards and Christmas cleans." },
      { q: "What sells best in holiday cleaning ads?", a: "A clean home by a date. Pre-guest deep cleans and post-party cleans, with a clear last booking date." },
      { q: "Do cleaning gift cards work as an ad?", a: "Yes, in December. Aim the ad at gift givers: new parents' friends, adult kids and busy families." },
    ],
  },
  {
    season: "holiday-season", trade: "restaurants",
    title: "Holiday Restaurant Ads: Party, Catering and Gift Card Ad Ideas",
    h1: "Holiday season ads for restaurants",
    description: "Holiday ad ideas for restaurants: office party bookings, catering trays, gift card ads, holiday meal pre-orders, New Year's Eve menus and when to start each one.",
    intro: "The holidays bring three kinds of guests: office parties, home hosts and gift buyers. Each needs its own ad and its own start date. One general holiday ad misses all three.",
    angles: [
      { title: "Office parties book early", detail: "Planners book in October and early November. Show the private room and a set menu per person." },
      { title: "Catering for home hosts", detail: "Hosts want one less thing to cook. Trays for 10 with a pickup time solve that." },
      { title: "Last-minute gift cards", detail: "Gift cards sell in the last two weeks before Christmas. Make them easy to buy online." },
      { title: "The New Year's Eve menu", detail: "A set menu and two seating times make NYE simple to plan. Open bookings in early December." },
    ],
    offers: ["A private room with a set menu per person", "Catering trays for 10 with pickup times", "Gift cards with a bonus card on larger amounts", "A New Year's Eve set menu with two seatings"],
    timing: [
      { when: "Mid-October", what: "Start office party ads. Show the room and the menu." },
      { when: "Early November", what: "Start Thanksgiving and holiday meal pre-order ads." },
      { when: "Early December", what: "Open New Year's Eve bookings. Start catering tray ads." },
      { when: "December 10 to 24", what: "Run gift card ads. Last-minute buyers peak here." },
      { when: "After New Year's", what: "Run gift card 'come use it' ads in January." },
    ],
    concepts: [
      ad(1, { hook: "Private room for 20. Book your date.", headline: "Office holiday party", primaryText: "Set menu, [price] per person. Our private room fits [number]. Dates in December are open now at [Your business]. Tap to ask about yours.", offer: "a private room with a set menu", cta: "Learn more", angle: "Gives planners the facts they need: room size, price per person and dates." }),
      ad(2, { hook: "Hosting this year? Skip the cooking.", headline: "Catering trays for 10", primaryText: "[Dish] and [dish] trays for 10, ready for pickup at [time]. Order 48 hours ahead from [Your business]. Plates and serving spoons included.", offer: "catering trays for 10", cta: "Order now", angle: "Solves the host's real problem: too much to cook, too little time." }),
      ad(3, { hook: "The gift that's easy to love.", headline: "Gift cards, buy online", primaryText: "Give a night out at [Your business]. Buy a gift card online in a minute. Buy [amount] and get a bonus [amount] card for you.", offer: "gift cards with a bonus card", cta: "Shop now", angle: "Easy, last-minute and with a small reward for the buyer." }),
      ad(4, { hook: "Ring in the new year with us.", headline: "New Year's Eve menu", primaryText: "Four courses. Two seatings: 6 and 9 p.m. [Your business], [street]. Book now. Tables go fast for NYE.", offer: "a New Year's Eve set menu", cta: "Book now", angle: "A set menu and fixed times make the plan easy. Booking now gives a reason to act." }),
      ad(5, { hook: "Thanksgiving dinner, done for you.", headline: "Pre-order your holiday meal", primaryText: "Turkey, sides and pie for [number] people. Pick up on [date] at [Your business]. Order by [date] online.", offer: "a holiday meal pre-order", cta: "Order now", angle: "A full meal with a pickup date and a clear order cutoff." }),
    ],
    avoid: ["Alcohol ads aimed at people under the legal drinking age. Meta requires age targeting.", "Holiday dates you might not open.", "Food photos that aren't your food."],
    faq: [
      { q: "When should restaurants start holiday ads?", a: "Mid-October for office parties. Early November for meal pre-orders. December for New Year's Eve and gift cards." },
      { q: "What are the best holiday offers for restaurants?", a: "A private room with a set menu, catering trays, gift cards and a New Year's Eve menu. Run each as its own ad." },
      { q: "Can restaurant holiday ads show wine or cocktails?", a: "Yes, with limits. Meta requires alcohol ads to target people of legal drinking age. Check local rules too." },
    ],
  },
];

export const seasonalTradePath = (seasonKey: string, trade: string) => `/seasonal/${seasonKey}/${trade}`;

export interface SeasonalTradePage extends SeasonalTradeContent {
  seasonDef: SeasonDef;
  industry: Industry;
  path: string;
  hubPath: string;
  tradePath: string;
  links: Array<{ href: string; label: string }>;
}

export function seasonalTradePage(seasonKey: string, trade: string): SeasonalTradePage | null {
  const c = SEASONAL_TRADES.find((x) => x.season === seasonKey && x.trade === trade);
  const s = season(seasonKey);
  const industry = getIndustry(trade);
  if (!c || !s || !industry) return null;
  const hubPath = `/seasonal/${s.key}`;
  const tradePath = `/ad-examples/${trade}`;
  return {
    ...c, seasonDef: s, industry, path: seasonalTradePath(s.key, trade), hubPath, tradePath,
    links: [
      { href: hubPath, label: `${s.name} ad ideas by industry` },
      { href: tradePath, label: `${industry.singular} ad examples` },
      { href: "/seasonal", label: "All seasons" },
    ],
  };
}

/** Pages for one season (the season hub links down to them). */
export function seasonalTradesFor(seasonKey: string): SeasonalTradePage[] {
  return SEASONAL_TRADES.filter((x) => x.season === seasonKey).map((x) => seasonalTradePage(x.season, x.trade)!).filter(Boolean);
}

/** Every string the page body renders from data (for the sibling-difference test). */
export function seasonalBodyStrings(p: SeasonalTradePage): string[] {
  return [
    p.h1, p.intro,
    ...p.angles.flatMap((a) => [a.title, a.detail]),
    ...p.offers,
    ...p.timing.flatMap((t) => [t.when, t.what]),
    ...p.concepts.flatMap((a) => [a.hook, a.headline, a.primaryText, a.cta, a.angle]),
    ...p.avoid,
    ...p.faq.flatMap((f) => [f.q, f.a]),
    ...(p.demo ? [p.demo.note] : []),
  ];
}
