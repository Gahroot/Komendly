// Trade copy + data picks for the /free-ads/<trade> landing pages (family A, goal "paying-custys"). Pure TS: the pages
// pass the committed Ad Library snapshot in, so this file never imports Next or Prisma. Every number on a page comes
// from that snapshot (with its date); the words here are hand-written per trade (offers, seasons, Meta policy notes,
// FAQ) and never hold invented stats, results or promised leads. Rule: a trade with no benchmark row or fewer than 2
// leaderboard ads gets no new page (legacy pages without data keep running but skip the data blocks).
import { UNLOCK_PACK } from "../ads/billing-config";
import { FREE_TRIAL_ADS } from "../ads/bonus-access";
import { getLeaderboard, leaderboardPath, type AdlibReport, type LeaderEntry } from "./adlib-report";
import { benchmarkPath, tradeBenchmark, type TradeBenchmark } from "./organic/benchmarks";
import { NICHE_TRADE_SLUGS } from "./free-ads-trades";

export interface NicheFaq { q: string; a: string }
/** A leaderboard ad, found by its state + "running since" date, with a short neutral note on how it is written. */
export interface NicheAdPick { state: string; since: string; note: string }
export interface NichePage {
  slug: string;
  /** Title/description noun: "dental practices". */
  who: string;
  headline: string;
  /** kmd_trade cookie value (an industries.ts slug), or null when no industry fits. */
  industry: string | null;
  /** /ad-examples/<slug> hub and template ads (a trade-playbooks slug), or null. */
  examples: string | null;
  services: string[];
  intro: string;
  offers: string[];
  seasons: string[];
  /** Meta ad-policy and legal notes for this trade (health claims, special ad categories, state rules). */
  policy: string[];
  faq: NicheFaq[];
  ads: NicheAdPick[];
}

const HEALTH_CLAIMS = "Meta rejects ads that say or imply they know a person's health. Write \"We fix chipped teeth\", not \"Is your chipped tooth embarrassing you?\"";
const BEFORE_AFTER = "Meta limits before-and-after photos in health and beauty ads. If you use one, show your own patient, with written consent, and a typical result.";
const ADULTS_ONLY = "Meta requires ads for cosmetic procedures to target people 18 and older.";
const RX_DRUG = "Botox and fillers are prescription treatments. Read Meta's rules on drug ads before you name a brand. The ad may get extra review.";
const TEENS = "Meta limits how you can target teens. Aim ads for kids' and teens' classes at parents.";
const LICENSE = "Many states require your contractor license number in ads. Check your state's rule.";

export const NICHE_PAGES: readonly NichePage[] = [
  {
    slug: "roofers", who: "roofing companies", headline: "Free Facebook ads for your roofing company, made from your website", industry: "roofers", examples: "roofers",
    services: ["roof repair", "roof replacement", "storm damage inspections"],
    intro: "Most homeowners don't need a roof today. Ads keep your name in front of them for the day they do.",
    offers: ["A free roof inspection or estimate, with one clear way to book it.", "Storm damage checks after hail or high wind, if you do insurance work.", "Gutter repair as a small first job (only if you offer it)."],
    seasons: ["Spring and fall: people plan roof work before summer heat and winter snow.", "After a storm: run storm-check ads within days, while people look up at their roofs.", "Late fall: a reminder to fix leaks before the first freeze."],
    policy: ["Several states ban roofers from offering to pay or waive a homeowner's insurance deductible. Leave that out of your ads.", LICENSE],
    faq: [
      { q: "Do Facebook ads work for roofers?", a: "They can. Since few people need a roof right now, roofing ads work best with a small next step, like a free inspection. Your area, offer and call-back speed decide the rest. We can't promise leads." },
      { q: "Should my roofing ad mention storm damage?", a: "Only if you do storm and insurance work. Name the towns you cover and show your own crew. Skip scare words and claims you can't back up." },
      { q: "What photos work best in roofing ads?", a: "Your own crew on a real roof looks more honest than a stock photo. A clear before-and-after of a roof you did is fine too. We use the photos on your website when they're sharp enough." },
      { q: "How much should a roofer spend on Facebook ads?", a: "Start with a budget you can afford to learn with. Give it a few weeks before you judge it. Our free ad budget calculator helps you plan the number." },
    ],
    ads: [
      { state: "NJ", since: "2020-12-09", note: "Leads with \"family owned\" and years in business, then asks for a free estimate. Short, with one action." },
      { state: "MD", since: "2023-04-28", note: "Names one kind of job (insurance restoration) and one offer (a free inspection). The reader knows at once if it fits." },
      { state: "PA", since: "2024-05-22", note: "Opens with the reason people wait (putting it off), then moves to a free offer." },
    ],
  },
  {
    slug: "plumbers", who: "plumbing companies", headline: "Free Facebook ads for your plumbing company, made from your website", industry: "plumbers", examples: "plumbers",
    services: ["leak and drain repair", "water heater repair and replacement", "sewer line work"],
    intro: "Most plumbing calls come on the day something breaks. Ads put your name in front of homeowners before that day.",
    offers: ["A flat-price drain clearing or water heater check (only if you offer it).", "Same-day or 24/7 service, if your crew answers at night.", "Water heater swaps for older tanks, with the brands you install."],
    seasons: ["Winter: frozen and burst pipe ads in cold areas.", "Before the holidays: clogged drains and guest-ready bathrooms.", "Spring: sump pump checks before heavy rain."],
    policy: [LICENSE],
    faq: [
      { q: "What should a plumber advertise on Facebook?", a: "Pick one job per ad: water heaters, drains or leaks. People scroll fast. One job and one way to book is easier to read than a list of every service." },
      { q: "Can I run ads for emergency plumbing calls?", a: "Yes, if someone answers the phone while the ad runs. Put your hours in the ad. Pause it at night if nobody picks up." },
      { q: "Do I need a video for plumbing ads?", a: "No. A clear photo of your van, your crew or a finished job is enough to start. We make image ads from your website." },
      { q: "Will these ads get me plumbing jobs?", a: "We can't promise that. The ads give you a clean start in your own brand. Your area, offer, budget and how fast you call back decide the rest." },
    ],
    ads: [
      { state: "CO", since: "2022-05-04", note: "Says family owned and gives a reason to pick them: they give back to the community. No price, no rush." },
      { state: "WI", since: "2022-06-20", note: "Lists jobs people look for: sumps, water heaters and repairs. \"Licensed\" and \"union\" build trust." },
      { state: "AZ", since: "2023-10-17", note: "Covers home and business work and mentions emergency service. A plain list that tells the reader what to call for." },
    ],
  },
  {
    slug: "hvac", who: "HVAC companies", headline: "Free Facebook ads for your HVAC company, made from your website", industry: "hvac", examples: "hvac",
    services: ["AC repair", "furnace and heat pump repair", "system replacement"],
    intro: "The phone rings all day in a heat wave and goes quiet in spring and fall. Ads in the slow months ask for tune-ups and replacement quotes.",
    offers: ["A spring AC tune-up or fall furnace check at a set price.", "A maintenance plan with visits twice a year (only if you sell one).", "Free replacement quotes for older systems."],
    seasons: ["Spring: AC tune-ups before the first hot week.", "Fall: furnace and heat pump checks before cold nights.", "Heat waves and cold snaps: short repair ads while people need help now."],
    policy: [LICENSE, "Name only rebates and credits that apply today in your area, and say who offers them."],
    faq: [
      { q: "When should HVAC companies run Facebook ads?", a: "Before the rush, not only during it. Tune-up ads in spring and fall fill the quiet weeks. Repair ads fit the first hot or cold days." },
      { q: "Should I put a price in my HVAC ad?", a: "A set price for a tune-up is easy to say yes to. For new systems, offer a free quote. Homes vary too much for one price." },
      { q: "Can I mention rebates or tax credits in HVAC ads?", a: "Only ones that apply today in your area. Rules change. A wrong rebate claim costs you trust and can get the ad rejected." },
      { q: "Are these ads made for my company or generic?", a: "For your company. We read your website for your services, towns and brand colors. You can fix anything before you download." },
    ],
    ads: [
      { state: "AR", since: "2024-07-21", note: "Names a set price for tune-ups and says it covers a spring and a fall checkup. Clear value, one action." },
      { state: "CA", since: "2024-01-09", note: "Short and friendly. Pairs HVAC with plumbing and ends with \"Book Now\"." },
      { state: "SC", since: "2024-09-17", note: "Lists heating, air and air quality, plus the area served. Plain, but the reader sees the fit." },
    ],
  },
  {
    slug: "landscapers", who: "landscaping companies", headline: "Free Facebook ads for your landscaping business, made from your website", industry: "landscapers", examples: "landscapers",
    services: ["weekly lawn care", "spring and fall cleanups", "landscape design and installs"],
    intro: "Lawn season starts fast. Ads before spring ask for sign-ups while people still plan their yards.",
    offers: ["Spring cleanup bookings before the first mow.", "Weekly mowing routes by neighborhood.", "Fall cleanup and leaf removal."],
    seasons: ["Late winter: spring cleanups and route sign-ups.", "Summer: patios, walls and other hardscape projects.", "Fall: leaf cleanup and aeration."],
    policy: [],
    faq: [
      { q: "When should a lawn care company start Facebook ads?", a: "A few weeks before the season starts in your area. People book spring cleanups early." },
      { q: "Should I advertise mowing or design work?", a: "Run them as separate ads. Mowing is a small weekly yes. Design and hardscape are big jobs that need photos of your past work." },
      { q: "Can I aim my ads at one neighborhood?", a: "Meta lets you pick an area around a pin on the map. Pick the streets near your routes so the drive stays short." },
      { q: "Do I need my own yard photos?", a: "Your own yards look more real than stock photos. If your site has job photos, we use them." },
    ],
    ads: [],
  },
  {
    slug: "cleaning-services", who: "cleaning companies", headline: "Free Facebook ads for your cleaning business, made from your website", industry: "cleaning-services", examples: "cleaning-services",
    services: ["recurring house cleaning", "deep cleans", "move-in/move-out cleaning"],
    intro: "People pick a cleaner they trust in their home. Ads that show your team, your checklist and your area give them reasons to trust you.",
    offers: ["A first deep clean, then a recurring plan.", "Move-in and move-out cleans for renters and sellers.", "Gift cleans for new parents or the holidays (only if you sell them)."],
    seasons: ["Spring: deep cleans.", "Summer: move-out cleans when leases end.", "November and December: cleans before guests arrive."],
    policy: [],
    faq: [
      { q: "What should a cleaning business put in a Facebook ad?", a: "Show who comes to the home, what's on your checklist and the area you serve. Trust is a big part of the choice." },
      { q: "Should I show my cleaning prices?", a: "A starting price for a standard home helps people sort themselves. Say what it covers, such as rooms and bathrooms." },
      { q: "House cleaning or office cleaning ads?", a: "Keep them apart. Homeowners and office managers care about different things." },
      { q: "Is \"insured and bonded\" worth saying?", a: "If it's true, yes. It answers a fear people have about letting a stranger in." },
    ],
    ads: [],
  },
  {
    slug: "electricians", who: "electricians", headline: "Free Facebook ads for your electrical business, made from your website", industry: "electricians", examples: "electricians",
    services: ["panel upgrades", "EV charger installs", "lighting and fixtures"],
    intro: "Homeowners think about an electrician when a breaker trips or a new EV arrives. Ads put your name in front of them for those planned jobs.",
    offers: ["EV charger installs for new EV owners.", "Panel upgrades for older homes or new appliances.", "Generator installs or service, if you sell them."],
    seasons: ["Before storm season: generator ads where outages are common.", "Fall and winter: holiday and outdoor lighting.", "Spring: home projects like new lights, outlets and fans."],
    policy: [LICENSE],
    faq: [
      { q: "What jobs should an electrician advertise?", a: "Planned jobs with a clear reason: EV chargers, panel upgrades, generators and lighting. They're easier to sell in an ad than \"all electrical work\"." },
      { q: "Do I need my license number in the ad?", a: "Many states require it in contractor ads. Look up your state's rule. If your license number is on your website, we can add it to the ad text." },
      { q: "Should electricians show prices in ads?", a: "For small fixed jobs, a starting price can help. For panels and generators, offer a free quote, since every home is different." },
      { q: "I get most work from referrals. Why run ads?", a: "Referrals come and go. Ads show your work to people who don't know you yet. Start small and watch what comes in." },
    ],
    ads: [
      { state: "DE", since: "2025-05-01", note: "Opens with a problem in two words (\"Lights out?\"), then gives reasons: same-day visits and upfront prices. The star on \"same-day\" points to fine print." },
      { state: "MA", since: "2025-06-05", note: "A plain list: generators, new homes, additions. It tells the reader which jobs they take." },
      { state: "ME", since: "2025-12-15", note: "Asks about the next power outage and points to a generator. A good fit where storms knock out power." },
    ],
  },
  {
    slug: "pest-control", who: "pest control companies", headline: "Free Facebook ads for your pest control company, made from your website", industry: "pest-control", examples: "pest-control",
    services: ["general pest treatments", "termite inspections", "rodent removal"],
    intro: "Bugs come back with the seasons. Ads timed to each one (ants, mosquitoes, mice) keep your name in front of homeowners all year.",
    offers: ["A first service at a set price, then a quarterly plan (only if you sell one).", "A free termite inspection.", "Mosquito treatments for summer yards and parties."],
    seasons: ["Spring: ants and termite swarms.", "Summer: mosquitoes and wasps.", "Fall and winter: mice and rats moving indoors."],
    policy: ["Don't call pesticides \"safe\" or \"non-toxic\". The EPA and many states restrict safety claims about pesticides. Describe how you treat around kids and pets instead."],
    faq: [
      { q: "What's the best pest control ad to run first?", a: "One pest, one season. \"Ants in the kitchen?\" in spring is clearer than \"all pests, all year\"." },
      { q: "Can I say my treatments are safe for kids and pets?", a: "Be careful. The EPA restricts safety claims about pesticides, and many states do too. Describe your process instead of calling it safe." },
      { q: "Should I push a yearly pest plan in the first ad?", a: "Most people start with one visit. Offer the first service. Tell them about the plan when your tech is at the door." },
      { q: "Do pest control ads need photos of bugs?", a: "No. Close-up bug photos turn some people off. Your tech, your truck or a clean home work too." },
    ],
    ads: [
      { state: "AZ", since: "2020-05-13", note: "Gives a reason to mention the ad, then stacks trust: locally owned, reviews and a promise of results." },
      { state: "FL", since: "2026-04-13", note: "Names one worry (termites and your home) and one free offer (a termite inspection)." },
      { state: "FL", since: "2026-06-30", note: "Starts with a question, then gives two set savings: one for quarterly service, one for termites." },
    ],
  },
  {
    slug: "painters", who: "painting companies", headline: "Free Facebook ads for your painting company, made from your website", industry: "painters", examples: "painters",
    services: ["interior painting", "exterior painting", "cabinet painting"],
    intro: "People plan paint jobs weeks ahead. Ads with your own finished rooms and homes give them a reason to ask you for a quote.",
    offers: ["Free color consults or estimates.", "Cabinet painting as a lower-cost choice than new cabinets.", "Deck and fence staining in the dry months."],
    seasons: ["Spring and summer: exteriors, decks and fences.", "Winter: interiors and cabinets.", "Before the holidays: rooms ready for guests."],
    policy: [],
    faq: [
      { q: "What do painting customers want to see in an ad?", a: "Clean lines and real rooms. Before-and-after photos from your own jobs show what you do." },
      { q: "Should painters run interior ads in winter?", a: "Yes. Exterior work slows in cold months, and people still repaint rooms and cabinets." },
      { q: "Do I need a price in my painting ad?", a: "Paint prices depend on size and prep. A free estimate is the usual offer." },
      { q: "Can the ads use my logo and colors?", a: "Yes. We pull your logo and colors from your website, so every ad looks like your company." },
    ],
    ads: [],
  },
  {
    slug: "dentists", who: "dental practices", headline: "Free Facebook ads for your dental practice, made from your website", industry: "dentists", examples: "dentists",
    services: ["cleanings and exams", "whitening", "implants and crowns"],
    intro: "Most people put off the dentist until something hurts. Ads remind them to book a cleaning and show the friendly side of your office.",
    offers: ["A new patient exam and cleaning (only if you offer it).", "Same-week emergency visits.", "Whitening or clear aligner consults."],
    seasons: ["January: many dental plans start new benefits.", "Late in the year: patients use benefits before they reset.", "Summer: kids' checkups before school starts."],
    policy: [HEALTH_CLAIMS, BEFORE_AFTER, "Your state dental board has its own ad rules, such as who may use the word \"specialist\"."],
    faq: [
      { q: "Can dentists advertise on Facebook?", a: "Yes, and many do. Meta's health rules apply: no copy that guesses at a reader's dental problems, and care with before-and-after photos." },
      { q: "What should a new patient ad say?", a: "What they get, what it costs or if insurance covers it, and how to book. Name the insurance you take if your site lists it." },
      { q: "Should I aim dental ads at families or adults?", a: "Run separate ads. Parents look for gentle care and easy times. Adults often look for cosmetic work or a quick fix." },
      { q: "Is this safe for patient privacy?", a: "We only read your public website. We never see patient records. Don't put patient names or photos in an ad without written consent." },
    ],
    ads: [
      { state: "NJ", since: "2022-03-24", note: "Ties the visit to a season (\"just in time for summer\") and lists what the office does to keep patients safe." },
      { state: "VA", since: "2024-03-05", note: "A checklist of three reasons, then one action: schedule a cleaning." },
      { state: "NC", since: "2024-03-18", note: "Speaks to parents in a stressful moment and says the office can help. A clear use for emergency slots." },
    ],
  },
  {
    slug: "cosmetic-dentists", who: "cosmetic and implant dentists", headline: "Free Facebook ads for your cosmetic or implant dental practice, made from your website", industry: "dentists", examples: "dentists",
    services: ["dental implants", "veneers", "smile makeovers"],
    intro: "Implants and veneers are big choices. People read and compare for weeks. Ads that explain the treatment and offer a consult keep you on their list.",
    offers: ["A free implant or smile consult (only if you offer it).", "A digital smile preview at the consult, if you have the tools.", "Monthly payment options through the lender you use."],
    seasons: ["Spring: veneers and whitening before weddings and reunions.", "Late in the year: patients plan big work around time off.", "January: new dental benefits on many plans."],
    policy: [HEALTH_CLAIMS, BEFORE_AFTER, "Cosmetic dentistry is not a recognized dental specialty. Many state boards limit who may say \"specialist\"."],
    faq: [
      { q: "How do I advertise dental implants on Facebook?", a: "Explain what an implant is, who it helps and what the first visit looks like. Offer a consult, not a hard sell. Big choices need trust first." },
      { q: "Can I show a price for implants?", a: "Yes, if it's your real price and you say what it includes. Hidden extras hurt trust. One ad below names one price per tooth with no hidden fees." },
      { q: "Can I call myself an implant specialist?", a: "Check your state dental board first. Many limit \"specialist\" to recognized specialties. \"We place implants\" says the same thing in plain words." },
      { q: "Are smile before-and-after photos allowed?", a: "Meta limits them in health and beauty ads. If you use one, show your own case with consent and a typical result." },
    ],
    ads: [
      { state: "IN", since: "2022-05-23", note: "Explains what implants do in one line, then offers a free consult." },
      { state: "MO", since: "2025-11-12", note: "Opens with three short questions about common smile worries, then points to treatments." },
      { state: "TX", since: "2025-11-21", note: "One treatment, one price and \"no hidden fees\". Clear, as long as the price is real." },
    ],
  },
  {
    slug: "orthodontists", who: "orthodontists", headline: "Free Facebook ads for your orthodontic practice, made from your website", industry: "dentists", examples: "dentists",
    services: ["braces for kids and teens", "clear aligners for adults", "free first exams"],
    intro: "Parents compare orthodontists for weeks. Adults wonder if it's too late. Ads that answer those doubts and offer a first exam speak to both.",
    offers: ["A free first exam or consult.", "Clear aligners for adults, braces for kids and teens.", "Virtual consults for busy parents."],
    seasons: ["Back to school: kids' exams before the school year.", "Summer: start braces while school is out.", "January: benefits reset on many plans."],
    policy: [HEALTH_CLAIMS, TEENS],
    faq: [
      { q: "Should orthodontists target parents or adults?", a: "Both, with separate ads. Parents ask about cost, timing and comfort. Adults ask if aligners fit their life." },
      { q: "Can I use the Invisalign name in my ads?", a: "Many providers do. Invisalign is a trademark of Align Technology. Check Align's rules for providers before you use the name or logo." },
      { q: "What's a good first offer for an orthodontist?", a: "A free first exam is common in this trade. Some of the ads below lead with it." },
      { q: "How do I talk about the cost of braces?", a: "Say if you offer monthly plans and take insurance. Exact prices depend on the case, so save them for the exam." },
    ],
    ads: [
      { state: "NC", since: "2023-06-07", note: "Lists every option (aligners, clear and metal braces) for every age, plus free consults in person or online." },
      { state: "MN", since: "2024-03-22", note: "Leads with a free exam and speaks to parents and adults at the same time." },
      { state: "TX", since: "2024-12-14", note: "Short: braces or aligners made for you, plus a free consult." },
    ],
  },
  {
    slug: "med-spas", who: "med spas", headline: "Free Facebook ads for your med spa, made from your website", industry: "med-spas", examples: "med-spas",
    services: ["Botox and fillers", "laser treatments", "facials and peels"],
    intro: "Med spa clients look for a clear offer and a provider they trust. Ads that show your injectors, your menu and a first-visit offer give them both.",
    offers: ["A new client price on one treatment.", "Memberships with a monthly treatment.", "Event bundles: lips and facials before holidays or weddings."],
    seasons: ["Fall and winter: start laser treatments while skin sees less sun.", "Before holidays and wedding season: injectables and facials.", "January: memberships and new-year plans."],
    policy: [ADULTS_ONLY, RX_DRUG, "Don't point at the reader's flaws. \"Smooth forehead lines\" is fine. \"Hate your wrinkles?\" is not."],
    faq: [
      { q: "What rules do med spa ads have to follow on Meta?", a: "Start with three: target adults 18 and up, keep copy away from the reader's body, and take care with before-and-after photos and drug brand names." },
      { q: "Should a med spa show prices per unit?", a: "Many do. Several ads below show a unit price. Make sure the price is real and say who it's for, like new clients." },
      { q: "One treatment per ad or the full menu?", a: "One treatment per ad is easier to read. Put the full menu on your booking page." },
      { q: "Can I use client photos in med spa ads?", a: "Only with written consent. Show real, typical results, not the best one you ever had." },
    ],
    ads: [
      { state: "NC", since: "2024-06-05", note: "A new patient price in the first line, a promo code and one action: schedule." },
      { state: "VA", since: "2025-05-18", note: "Starts with a problem (\"Tired of shaving?\"), ties it to summer and shows the sale and regular price." },
      { state: "NY", since: "2026-04-04", note: "Aimed at current members: an add-on at a set price. Ads can sell to people who already know you." },
    ],
  },
  {
    slug: "botox-fillers", who: "Botox and filler injectors", headline: "Free Facebook ads for your injectables business, made from your website", industry: "med-spas", examples: "med-spas",
    services: ["Botox and wrinkle relaxers", "lip filler", "facial balancing"],
    intro: "Injectable clients book with a person, not a logo. Ads that show your injector, your style and a first-visit offer give them a reason to book.",
    offers: ["A first-visit price per unit for new clients.", "A free consult before the first treatment.", "Lip filler or facial balancing packages."],
    seasons: ["Before holidays and wedding season.", "Spring: a refresh before summer events.", "Every few months: reminders for returning clients, since results fade."],
    policy: [ADULTS_ONLY, RX_DRUG, "Don't promise how long results last or that a treatment has no side effects."],
    faq: [
      { q: "Can I say \"Botox\" in a Facebook ad?", a: "Many injectors do. Botox is the brand name of a prescription drug, so Meta's drug rules apply and the ad may get extra review. Some injectors write \"tox\" or \"wrinkle relaxer\"." },
      { q: "Is a low price per unit a good hook?", a: "It's common. It also draws price shoppers. Pair it with your injector's name and training, so people book for trust too." },
      { q: "Can I target injectable ads by age?", a: "Meta requires cosmetic procedure ads to go to people 18 and up. Past that, a wide adult audience near you is a fine start." },
      { q: "Should the injector be in the ad?", a: "If they're willing, yes. A face and a name say more than a logo." },
    ],
    ads: [
      { state: "GA", since: "2024-11-11", note: "A first-visit offer and a short menu of treatments in one line, then \"Book now\"." },
      { state: "MA", since: "2025-04-15", note: "A new patient unit price plus a free consult. It's clear who the deal is for." },
      { state: "TX", since: "2025-11-04", note: "No price. Sells the idea of natural results (\"enhancing your natural beauty\")." },
    ],
  },
  {
    slug: "laser-hair-removal", who: "laser hair removal clinics", headline: "Free Facebook ads for your laser hair removal clinic, made from your website", industry: "med-spas", examples: "med-spas",
    services: ["laser hair removal packages", "men's laser packages", "free consults"],
    intro: "Laser hair removal takes several sessions, so clients plan ahead. Ads in the right months ask them to start in time for summer.",
    offers: ["Package prices by body area.", "A free consult or test spot.", "Men's packages for back and chest."],
    seasons: ["Fall and winter: the best time to start, with less sun on the skin.", "Late winter: \"smooth by summer\" if they start now.", "Summer: sell packages that start in the fall."],
    policy: [ADULTS_ONLY, "Don't promise \"permanent\" or \"painless\". The FDA clears these lasers for permanent hair reduction, not permanent removal."],
    faq: [
      { q: "When should I run laser hair removal ads?", a: "Start in late summer and fall. Most clients need several sessions, and lasers work best on skin that isn't tanned." },
      { q: "Can I say \"permanent\" in a laser ad?", a: "Say \"permanent hair reduction\". That's the FDA's wording for these lasers. \"Permanent removal\" is a claim you can't back up." },
      { q: "Should I advertise laser hair removal to men?", a: "If you treat men, yes, with their own ad. Back, chest and beard lines are common asks. One ad below does this." },
      { q: "Price per session or per package?", a: "Packages fit how the treatment works. Show which areas and how many sessions the package covers." },
    ],
    ads: [
      { state: "TX", since: "2024-02-17", note: "A monthly special with a bonus area. Easy to understand in one read." },
      { state: "NY", since: "2025-09-13", note: "Speaks to men only, lists every area in the package and gives one price." },
      { state: "GA", since: "2025-07-07", note: "Opens like a chat with a friend and promises the real story. A myth-busting hook with no price." },
    ],
  },
  {
    slug: "chiropractors", who: "chiropractors", headline: "Free Facebook ads for your chiropractic office, made from your website", industry: "chiropractors", examples: "chiropractors",
    services: ["adjustments", "sports injury care", "posture and back care"],
    intro: "New patients often wait until pain stops them. Ads that offer a simple first visit and show who you are make that first step easier.",
    offers: ["A new patient visit with exam and first adjustment at a set price.", "Care after a car accident, if you take those cases.", "Sports and posture care for active people."],
    seasons: ["January: new routines and new insurance plans.", "Spring and summer: sports and yard-work aches.", "Holiday travel: stiff backs after long drives."],
    policy: ["Meta rejects ads that say or imply they know a person's health. Write \"We help with back pain\", not \"Is back pain ruining your life?\"", "Don't claim to cure conditions. The FTC and state boards act on health claims you can't prove."],
    faq: [
      { q: "What's a good new patient offer for a chiropractor?", a: "A set price for the first visit, with an exam and adjustment, is common. Two ads below lead with one. Use your real price." },
      { q: "Can I say I treat back pain in my ad?", a: "Yes, describe what you do. Don't write as if you know the reader's pain. Meta rejects ads that say or imply a personal health condition." },
      { q: "Should chiropractic ads talk about research?", a: "Keep claims small and true. Skip \"cure\" and big promises. The FTC and state boards act on health claims you can't prove." },
      { q: "Video or photo for a chiropractor ad?", a: "Either. A short clip of you explaining a first visit lets people see who they'll meet. We make image ads from your website to start." },
    ],
    ads: [
      { state: "MN", since: "2025-11-24", note: "Names the bundle (exam, x-rays, adjustment) and one price. The button says \"Get Offer\"." },
      { state: "TN", since: "2026-05-26", note: "Says getting started is easy, then lists what the new patient special covers." },
      { state: "KY", since: "2025-12-30", note: "Speaks to people after an accident or injury, in plain words." },
    ],
  },
  {
    slug: "auto-repair", who: "auto repair shops", headline: "Free Facebook ads for your auto repair shop, made from your website", industry: "auto-repair", examples: "auto-repair",
    services: ["brakes", "oil changes and maintenance", "check-engine diagnostics"],
    intro: "Drivers want a shop they trust before the check engine light comes on. Ads that show your bays, your techs and fair prices tell them why to trust you.",
    offers: ["A set price for oil changes or brake checks.", "Free check engine light scans, if you offer them.", "A parts and labor warranty, with the real terms."],
    seasons: ["Fall: winter checks, batteries and tires.", "Before summer road trips: AC and tune-ups.", "Tax refund season: bigger repairs people put off."],
    policy: [],
    faq: [
      { q: "What should an auto repair ad say?", a: "Why people can trust you: honest quotes, a warranty, years open. The ads below lead with trust, not price." },
      { q: "Should my repair shop post coupons?", a: "A set price on a common job works well as an offer. Keep the terms plain, such as which cars it covers." },
      { q: "How big an area should a repair shop target?", a: "Pick the area people will drive from for a repair. For most shops that's a small circle around the shop." },
      { q: "Can I use photos of cars I worked on?", a: "Yes, your shop and your work. Hide license plates and ask before you show a customer's face." },
    ],
    ads: [
      { state: "CO", since: "2022-09-02", note: "Opens with the worry every driver has (what will the shop say?), then speaks to honesty." },
      { state: "CA", since: "2023-10-18", note: "Three reasons in one line: shorter waits, lower prices, friendly service." },
      { state: "MA", since: "2024-06-28", note: "Tells drivers after a crash that they can pick their shop. A useful fact, not a sales line." },
    ],
  },
  {
    slug: "auto-detailing", who: "auto detailers", headline: "Free Facebook ads for your detailing business, made from your website", industry: "mobile-detailing", examples: "mobile-detailing",
    services: ["interior detailing", "exterior wash and wax", "ceramic coating"],
    intro: "Detailing sells on looks. Ads with your own before-and-after shots and a clear price list let people see the work.",
    offers: ["An interior or full detail at a set price.", "Ceramic coating with a consult.", "Gift cards for the holidays."],
    seasons: ["Spring: salt and pollen cleanup.", "Before the holidays: gift cards.", "Summer: road trip details, inside and out."],
    policy: [],
    faq: [
      { q: "What should a detailing ad show?", a: "Your own work. A clean before-and-after of a real car beats a stock photo." },
      { q: "Mobile or shop: does it matter in the ad?", a: "Yes, say it first. \"We come to you\" is a reason to book. One ad below leads with it." },
      { q: "Should detailers list prices?", a: "A starting price for each package helps people pick. Say what it includes, like vacuum, shampoo or wax." },
      { q: "How do I sell ceramic coating in an ad?", a: "Explain what it does in plain words. Offer a consult, since cars and paint differ." },
    ],
    ads: [
      { state: "VA", since: "2023-03-11", note: "Leads with \"comes to your doorstep\", then lists services." },
      { state: "WA", since: "2025-10-06", note: "A warm hook (\"Treat your car like you love it\") and a service list." },
      { state: "AR", since: "2026-01-02", note: "Short and steady, and it mentions gift cards. An easy holiday angle." },
    ],
  },
  {
    slug: "tire-shops", who: "tire shops", headline: "Free Facebook ads for your tire shop, made from your website", industry: "auto-repair", examples: "auto-repair",
    services: ["new and used tires", "wheel alignments", "seasonal tire swaps"],
    intro: "Most drivers buy tires when they must. Ads with clear deals and fast service keep your shop in mind for that day.",
    offers: ["A deal on a set of four.", "An alignment with a tire set.", "Seasonal tire swaps where winters are cold."],
    seasons: ["Fall: winter tires and swaps.", "Spring: swap back, plus alignment checks.", "Before summer trips: tire checks."],
    policy: ["Ads that promote credit or financing go in Meta's special ad category for financial products, which limits targeting. Check Meta's guide if your ad leads with financing."],
    faq: [
      { q: "What tire deals do shops run in ads?", a: "Deals that are easy to read: buy a set, get something with it. One ad below gives the fourth tire free with three." },
      { q: "Should I list tire brands?", a: "If you carry known brands, yes. A brand name helps people trust the price." },
      { q: "Can I advertise used tires?", a: "Yes. Say how you check them and how much tread is left." },
      { q: "Do I need a separate ad for alignments?", a: "It helps. An alignment is a small job that brings people in. One ad below offers a set saving on it." },
    ],
    ads: [
      { state: "MA", since: "2025-06-30", note: "A clear deal: buy three, get the fourth free. Adds a second reason to visit: state inspections." },
      { state: "GA", since: "2025-12-01", note: "Explains why alignments matter, then gives a set saving." },
      { state: "FL", since: "2026-03-03", note: "A bundle for truck and Jeep owners: free extras with a wheel and tire package." },
    ],
  },
  {
    slug: "window-tint", who: "window tint shops", headline: "Free Facebook ads for your window tint shop, made from your website", industry: null, examples: null,
    services: ["car window tint", "paint protection film", "ceramic coatings"],
    intro: "Tint buyers want a clean install that's legal in their state. Ads that show your work and answer the legal question up front make the quote request easy.",
    offers: ["A free quote by car model.", "Ceramic tint for heat control.", "Paint protection film and coatings, if you install them."],
    seasons: ["Spring and summer: heat and glare.", "Tax refund season: car upgrades.", "When new models arrive: protect new paint and glass from day one."],
    policy: ["Each state sets its own tint darkness limits. Don't advertise tint that's illegal on front windows in your state."],
    faq: [
      { q: "What's legal window tint in my state?", a: "It depends on the state and the window. Look up your state's limits and say in the ad that you install legal tint." },
      { q: "Should I sell tint and PPF in the same ad?", a: "Keep them apart. Tint buyers care about heat and privacy. PPF buyers care about paint chips." },
      { q: "What photos work for tint ads?", a: "Cars you tinted, shot outside in daylight. A short clip of the install works too." },
      { q: "Should a tint shop show prices?", a: "A starting price by car type helps. Name the film, since film types vary." },
    ],
    ads: [
      { state: "MO", since: "2025-06-11", note: "Picks a side: the best install over the lowest price. Then a free estimate." },
      { state: "TX", since: "2025-11-13", note: "Bundles three services into one fast quote." },
      { state: "CT", since: "2026-04-22", note: "Starts with what the car cost, then shows how fast new paint gets chipped. A clear reason to buy PPF." },
    ],
  },
  {
    slug: "car-dealerships", who: "car dealerships", headline: "Free Facebook ads for your car dealership, made from your website", industry: null, examples: null,
    services: ["used car sales", "trade-ins", "financing help"],
    intro: "Car buyers scroll cars online for weeks before they visit. Ads that show real cars, real prices and how financing works give them a reason to visit your lot.",
    offers: ["Featured cars with the real price.", "Trade-in value checks.", "Financing help for tough credit, if you offer it."],
    seasons: ["Tax refund season: down payments.", "Year-end: model-year clearance.", "Holiday weekends: sales events."],
    policy: ["Ads that offer car loans or financing go in Meta's special ad category for financial products. Meta then limits age, gender and zip code targeting.", "Show the real price and say what it includes. The FTC acts on misleading car ads."],
    faq: [
      { q: "Do car dealership ads need a special ad category?", a: "If the ad offers credit or financing, yes. Meta puts it in a special category for financial products, which limits who you can target. Check Meta's guide before you launch." },
      { q: "What should a used car ad show?", a: "One car, clear photos, the real price and the mileage. Buyers want facts first." },
      { q: "Can I advertise \"buy here pay here\"?", a: "Yes, many dealers do. It's a financing offer, so the special ad category applies." },
      { q: "Do these ads pull my inventory?", a: "No. We make brand ads from your website: your lot, your promise, your area. Inventory ads come from a car feed in Meta's own tools." },
    ],
    ads: [
      { state: "GA", since: "2025-12-16", note: "Speaks to buyers who heard no before and offers a pre-qualify step." },
      { state: "AZ", since: "2025-08-18", note: "Leads with years in business and a friendly tone." },
      { state: "MI", since: "2025-07-15", note: "Three reasons in a short list: selection, financing and trade-ins." },
    ],
  },
  {
    slug: "personal-injury-lawyers", who: "personal injury lawyers", headline: "Free Facebook ads for your personal injury law firm, made from your website", industry: "law-firms", examples: "law-firms",
    services: ["car accident cases", "truck accident cases", "free case reviews"],
    intro: "People hire an injury lawyer after the worst day of their year. Ads that explain their rights in plain words and show a real person make the first call easier.",
    offers: ["A free case review.", "No fee unless you win, if that's your fee deal and your state allows the wording.", "Help in Spanish or other languages your team speaks."],
    seasons: ["Holiday travel and summer road trips: car crash ads.", "Winter: slip-and-fall cases in icy areas.", "Year-round: truck and work injury cases."],
    policy: ["Your state bar sets the rules for lawyer ads. Many require a label such as \"Attorney Advertising\" or a past-results disclaimer.", "Don't promise an outcome or a dollar amount.", "Write about the event (\"After a crash, know your rights\"), not about the reader's body or health."],
    faq: [
      { q: "Are lawyers allowed to run Facebook ads?", a: "Yes. Your state bar's ad rules apply on top of Meta's. Some states want labels or disclaimers on every ad." },
      { q: "Can I share case results in an ad?", a: "Only if your state bar allows it, often with a note that past results don't promise future ones. Many firms leave numbers out." },
      { q: "What should a law firm's first ad offer?", a: "A free case review is the norm. Say how to reach you and when someone answers." },
      { q: "Should the lawyer be in the ad?", a: "Yes, if you can. People want to know who they'll talk to. A short video of you explaining one right works too." },
    ],
    ads: [
      { state: "TX", since: "2022-02-15", note: "Picks one case type (truck wrecks) and explains why it's different." },
      { state: "GA", since: "2020-11-16", note: "Lists three practice areas and offers a free consult by phone or form." },
      { state: "WI", since: "2023-11-01", note: "Uses a short quote as the hook and promises personal attention." },
    ],
  },
  {
    slug: "solar-installers", who: "solar installers", headline: "Free Facebook ads for your solar company, made from your website", industry: "solar-installers", examples: "solar-installers",
    services: ["home solar installs", "battery storage", "system design"],
    intro: "Solar is a big buy with a lot of noise around it. Ads from a local installer that explain the steps and stay honest about savings give people a reason to call you.",
    offers: ["A free home solar and battery check.", "Battery backup for power outages.", "Help with permits and utility paperwork."],
    seasons: ["Storm and outage season: battery backup.", "Spring: install before summer bills.", "Rate changes: when your utility raises prices."],
    policy: ["Don't promise \"free solar\" or exact savings. Meta rejects misleading claims, and the FTC acts on them.", "Federal solar tax credit rules changed in 2025. Check what applies today before an ad names any credit or rebate."],
    faq: [
      { q: "Can I mention the solar tax credit in ads?", a: "Check first. Federal credit rules changed in 2025. Name only credits and rebates that apply now in your area." },
      { q: "Should solar ads lead with batteries or panels?", a: "Where outages are common, battery backup is an easy story to tell. Two ads below lead with it." },
      { q: "How do I sound different from big national solar sellers?", a: "Be local. Name your towns, your crew and how long you've been there. Show homes you did." },
      { q: "Should the ad show savings numbers?", a: "Only real ones, with what they're based on. Skip big promises. They cost trust." },
    ],
    ads: [
      { state: "AZ", since: "2025-11-25", note: "Pairs solar with battery storage and leans on \"trusted local installer\"." },
      { state: "VT", since: "2026-02-24", note: "One clear benefit: you're not sitting in the dark in an outage. It names the state." },
      { state: "DC", since: "2026-01-21", note: "Names the worry (the process) and lists the steps the company handles." },
    ],
  },
  {
    slug: "martial-arts", who: "martial arts schools", headline: "Free Facebook ads for your martial arts school, made from your website", industry: null, examples: null,
    services: ["kids' classes", "adult classes", "self-defense"],
    intro: "Parents want confidence and focus for their kids. Adults want fitness and self-defense. Ads that speak to one of them, with a free first class, make the first visit easy.",
    offers: ["A free first class or trial week.", "Kids' classes by age group.", "Adult self-defense or jiu-jitsu intro classes."],
    seasons: ["Back to school: kids' programs.", "January: adults' new-year goals.", "Summer: camps for kids out of school."],
    policy: [TEENS],
    faq: [
      { q: "Should I advertise kids' or adult martial arts classes?", a: "Run both, as separate ads. Parents and adults care about different things." },
      { q: "What's a good offer for a martial arts school?", a: "A free first class or a free week is common. Several ads below lead with one." },
      { q: "Should I show sparring in my ads?", a: "For kids' ads, show smiling kids and instructors in class. Hard sparring can worry parents. Ask parents before you post their kids." },
      { q: "Do I put class prices in the ad?", a: "Many schools save prices for the first visit, where they can explain the plans." },
    ],
    ads: [
      { state: "GA", since: "2022-07-16", note: "Spells out age groups, so parents know there's a class for their child." },
      { state: "WA", since: "2023-09-07", note: "Leads with a free welcome pass for new students." },
      { state: "CA", since: "2025-04-04", note: "A free week and classes for small kids up to adults." },
    ],
  },
  {
    slug: "yoga-pilates-studios", who: "yoga and Pilates studios", headline: "Free Facebook ads for your yoga or Pilates studio, made from your website", industry: "yoga-studios", examples: "yoga-studios",
    services: ["beginner classes", "intro passes", "reformer and private sessions"],
    intro: "New students worry they're not flexible or fit enough. Ads that show real classes and a low-risk intro offer answer that worry.",
    offers: ["An intro pass for new students.", "Beginner classes on set days.", "Reformer or private sessions, if you have them."],
    seasons: ["January: new-year goals.", "September: back to a routine after summer.", "Spring: outdoor and special-event classes."],
    policy: ["Keep health claims small. Say what a class is like, not what it cures."],
    faq: [
      { q: "What intro offer do yoga studios use?", a: "A set price for a first week or month for new students. Two ads below do this." },
      { q: "How do I reach beginners with my ads?", a: "Show regular people in class, not only advanced poses. Say \"beginners welcome\" if it's true." },
      { q: "Yoga and Pilates in the same ad?", a: "Keep them apart if you teach both. People look for one or the other." },
      { q: "Can I say yoga helps with pain or stress?", a: "Keep it modest and true. Describe the class. Meta and the FTC both watch for health promises." },
    ],
    ads: [
      { state: "TX", since: "2025-03-03", note: "A new student price for a short trial, plus a warm \"feels like home\" tone." },
      { state: "MD", since: "2025-07-12", note: "A month of unlimited classes for new students, with a line for people who only want to try it." },
      { state: "LA", since: "2025-02-07", note: "Opens with a question about stress and stiffness, then describes classes for all levels." },
    ],
  },
];

/** Shared on every trade page (kept to a few lines so siblings stay distinct). */
export const SHARED_FAQ: readonly NicheFaq[] = [
  { q: "Is it free?", a: `Yes. Your ${FREE_TRIAL_ADS} free ads need no card. You pay only if you want the rest of the pack ($${UNLOCK_PACK.priceCents / 100} once) or a plan.` },
  { q: "Where can I run the ads?", a: "On Facebook, Instagram or anywhere you advertise. They come in the feed size. They're yours to use. You post them yourself." },
];

export function nichePage(slug: string): NichePage | undefined {
  return NICHE_PAGES.find((p) => p.slug === slug);
}
export const nichePath = (slug: string) => `/free-ads/${slug}`;
/** Page title (the root layout appends " | Komendly"; never add it here). */
export const nicheTitle = (p: Pick<NichePage, "who">) => `Free Facebook ads for ${p.who}: ${FREE_TRIAL_ADS} ads from your website`;
export const nicheDescription = (p: Pick<NichePage, "who" | "services">) => `For ${p.who}. Paste your website. Get ${FREE_TRIAL_ADS} Facebook ads for ${p.services[0]}, ${p.services[1]} and more in a few minutes. Free, no card.`;
export const nicheFaq = (p: NichePage): NicheFaq[] => [...p.faq, ...SHARED_FAQ];

export interface NicheAd extends LeaderEntry { note: string }
export interface NicheData { collectedOn: string; bench: TradeBenchmark | null; ads: NicheAd[]; leaderboard: string | null; benchmark: string | null }

/** Benchmark (only for trades with >= MIN_GROUP advertisers) + the picked leaderboard ads found in this report. */
export function nicheData(r: AdlibReport, slug: string): NicheData {
  const p = nichePage(slug);
  const bench = tradeBenchmark(r, slug);
  const lb = getLeaderboard(r, slug);
  const ads = (p?.ads ?? []).flatMap((a) => {
    const e = lb?.entries.find((x) => x.state === a.state && x.since === a.since);
    return e ? [{ ...e, note: a.note }] : [];
  });
  return { collectedOn: r.collectedOn, bench, ads: ads.length >= 2 ? ads : [], leaderboard: lb?.indexable ? leaderboardPath(slug) : null, benchmark: bench ? benchmarkPath(slug) : null };
}

/** True when a trade may have a page (rule 10: benchmark data and at least 2 real ads). Legacy pages are exempt. */
export const hasNicheData = (r: AdlibReport, slug: string) => { const d = nicheData(r, slug); return !!d.bench && d.ads.length >= 2; };

/** The 3 legacy trades with no Ad Library sample yet: their pages predate the data and skip the data blocks. */
export const LEGACY_NO_DATA: readonly string[] = ["landscapers", "cleaning-services", "painters"];

/** All trade-specific words on a page (for the sibling-overlap test). */
export function nicheStrings(p: NichePage): string[] {
  return [p.headline, p.intro, ...p.offers, ...p.seasons, ...p.policy, ...nicheFaq(p).flatMap((f) => [f.q, f.a]), ...p.ads.map((a) => a.note)];
}

export { NICHE_TRADE_SLUGS };
