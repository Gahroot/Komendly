// Curated for existing industry pages only. Seasonal, Instagram and near-match pins are not fallbacks.
interface ServiceExample {
  slug: string;
  alt: string;
  heading: string;
  jobs: [label: string, copy: string][];
  cta: string;
}

const examples: ServiceExample[] = [
  {
    slug: "plumbers",
    alt: "Sample Facebook ad for a fictional plumbing business",
    heading: "Two plumbing ads for two different jobs",
    jobs: [
      ["Burst pipe", "“Water leaking? Call [shop] for leak repair in [service area].” Put the phone number first. Run it only when someone can answer; don’t promise a response time you can’t meet."],
      ["Water heater replacement", "“Replacing your tank? Ask [shop] for a written installation estimate.” Show an install you have permission to share and link to an estimate form. This homeowner has time to compare options."],
    ],
    cta: "Make free Facebook and Instagram ads from your plumbing website",
  },
  {
    slug: "hvac",
    alt: "Sample Northwind Heating & Air Facebook ad for heating and cooling service",
    heading: "A broken AC needs a different ad from a spring tune-up",
    jobs: [
      ["No cooling", "“AC stopped cooling in [town]? Call to check today’s diagnostic openings.” State the visit fee before asking someone to book. Pause the ad when your dispatch board fills up."],
      ["Pre-season maintenance", "“Book a cooling check before you switch the system on for summer.” List what the check includes, whether filters cost extra and which systems you service. Send readers to scheduled slots, not the emergency line."],
    ],
    cta: "Turn my HVAC service menu into free ads",
  },
  {
    slug: "roofers",
    alt: "Ridgeback Roofing demo Facebook ad offering new roof installation",
    heading: "Sell the roof inspection separately from the reroof",
    jobs: [
      ["A stain after rain", "“New ceiling stain? Book a roof leak inspection in [area].” Tell the homeowner whether they’ll get photos and a written repair scope. A stain alone isn’t evidence they need a new roof."],
      ["Comparing replacement bids", "“Ask for a shingle replacement estimate with tear-off and disposal itemized.” Show a completed roof with permission. Explain how you price damaged decking if it turns up after tear-off; that’s what makes two bids hard to compare."],
    ],
    cta: "Make a free ad for my roofing estimates",
  },
  {
    slug: "electricians",
    alt: "Volt Ready Electric sample Facebook ad for residential and business electrical work",
    heading: "Give an EV owner and a remodeler different quote forms",
    jobs: [
      ["Home charging", "“Want to charge where you park? Request a home charger site visit.” Ask where the car parks relative to the panel and whether the owner already has a charger. Don’t quote an installed price before checking capacity and the cable run."],
      ["Kitchen renovation", "“Planning a kitchen refit? Bring your appliance list to a wiring walkthrough.” Ask for the floor plan and cabinet delivery date. Tell the buyer who coordinates permits and when the rough-in needs to happen."],
    ],
    cta: "Create free ads for my electrical site visits",
  },
  {
    slug: "landscapers",
    alt: "Greenline Landscaping demo Facebook ad about year-round yard care",
    heading: "Fill a mowing route or book a design walk",
    jobs: [
      ["Weekly mowing", "“We mow [neighborhood] on [weekday]. Check whether your lawn fits the route.” Lead with the route day. Ask for the address and gate width, and say whether edging and clipping removal are part of each cut."],
      ["A new planting bed", "“Book a garden walk to plan a bed for that shady side yard.” Show one planting plan beside the finished bed with the owner’s permission. Say whether the design visit is billed separately from plants and installation."],
    ],
    cta: "Build free ads for my landscaping routes and design visits",
  },
  {
    slug: "cleaning-services",
    alt: "Brightside Cleaning sample Facebook ad for professional home cleaning",
    heading: "Quote an empty apartment differently from a lived-in home",
    jobs: [
      ["Key handover", "“Moving out by [date]? Request an empty-home clean before the keys go back.” Ask when movers leave and whether the oven and inside cabinets are on the landlord’s checklist. Price those items explicitly instead of promising a deposit refund."],
      ["Every other week", "“Choose a recurring cleaning day in [area].” Separate the first deep-clean price from the maintenance rate. List the rooms covered so the buyer knows what will actually get done on the second visit."],
    ],
    cta: "Make free ads from my cleaning packages",
  },
  {
    slug: "painters",
    alt: "Fresh Coat Painters demo Facebook ad offering interior and exterior painting",
    heading: "Show the prep behind a paint quote",
    jobs: [
      ["Occupied rooms", "“Repainting before guests arrive? Get a room-by-room interior quote.” Say who moves furniture, which surfaces get patched and whether ceilings and trim are included. Ask for the date the room needs to be usable again."],
      ["Exterior repaint", "“Book a siding and trim walkthrough for [season].” Pair a finished facade with a close-up of the scraping and priming on the same job. Explain what happens to the start date if wet siding delays the crew."],
    ],
    cta: "Create a free ad for my painting walkthroughs",
  },
  {
    slug: "pest-control",
    alt: "Shieldline Pest Control sample Facebook ad for residential pest service",
    heading: "Match the pest ad to the evidence the homeowner has",
    jobs: [
      ["Noise in the attic", "“Hearing scratching overhead? Schedule a rodent entry-point inspection.” Say which spaces you inspect and whether sealing gaps is a separate quote. Don’t sell a trapping visit as a permanent fix."],
      ["Mosquito season", "“Compare yard treatment plans for [season].” Specify the visit interval, what happens after rain and where families can read re-entry instructions. Link to the plan terms rather than promising a bite-free party."],
    ],
    cta: "Draft free ads for my pest inspections and plans",
  },
  {
    slug: "auto-repair",
    alt: "Gearhouse Auto Repair demo Facebook ad for car repair service",
    heading: "Book a diagnostic bay, not a repair you haven’t diagnosed",
    jobs: [
      ["Check-engine light", "“Light on? Reserve diagnostic time for your [make/model].” Explain the difference between reading a code and testing its cause. State the diagnostic charge and how you get approval before replacing parts."],
      ["Mileage milestone", "“Coming up on [mileage]? Ask for a service estimate for your model year.” Request the mileage and service history so the quote doesn’t include work already done. Offer a drop-off window rather than a universal package price."],
    ],
    cta: "Make free ads for my shop’s diagnostic and service bays",
  },
  {
    slug: "solar-installers",
    alt: "Sunward Solar sample Facebook ad for home solar installation",
    heading: "Separate the electricity-bill question from the backup-power question",
    jobs: [
      ["Rooftop solar", "“Bring a year of electricity use to a roof assessment.” Show buyers where their estimate lists roof orientation, shade and the local export rate. Invite them to compare assumptions, not a guaranteed savings number."],
      ["Battery backup", "“Which circuits would you keep running in an outage? Book a backup-load review.” Ask for the must-have appliances. Explain the difference between backing up selected circuits and quoting the whole house."],
    ],
    cta: "Build a free ad for my solar assessments",
  },
  {
    slug: "dentists",
    alt: "Maple Grove Dental demo Facebook ad for a family dental practice",
    heading: "Help a new patient pick the right dental appointment",
    jobs: [
      ["First routine visit", "“New to [town]? See what’s included in a first dental visit.” Separate the exam and X-ray fees from any cleaning charge. Link to the insurance verification desk rather than implying every plan covers the visit."],
      ["Broken filling", "“Call [practice] to check openings for a broken filling.” Give the staffed hours and explain that the appointment starts with an assessment. Don’t promise a finished restoration in the same slot."],
    ],
    cta: "Create free ads for my dental appointment types",
  },
  {
    slug: "chiropractors",
    alt: "Alignwell Chiropractic sample Facebook ad introducing chiropractic care",
    heading: "Explain the first chiropractic visit before advertising a care plan",
    jobs: [
      ["New-patient evaluation", "“Meet [clinician] and see how a first evaluation works.” Walk through the history, exam and discussion of options. Specify the visit length and fee, including whether treatment that day is a separate decision and charge."],
      ["Returning patients", "“Already a patient at [office]? Check follow-up hours after work.” Link to the existing-patient scheduler, not a discounted first-exam form. Advertise actual appointment times instead of promising relief in a fixed number of sessions."],
    ],
    cta: "Make free first-visit ads for my chiropractic office",
  },
  {
    slug: "med-spas",
    alt: "Glow Room Med Spa demo Facebook ad for personalized med spa care",
    heading: "Tell med spa buyers what they are reserving",
    jobs: [
      ["Treatment consultation", "“Meet the provider to discuss options, downtime and suitability.” Name the provider’s actual credentials and state whether the consult fee is credited toward treatment. A consultation booking shouldn’t commit someone to a procedure."],
      ["Facial appointment", "“Choose a [duration]-minute facial at [spa].” List the steps included in the base price and mark optional add-ons before checkout. Link straight to that facial’s calendar so the reader can compare the total time and cost."],
    ],
    cta: "Turn my med spa consultation and facial menu into free ads",
  },
];

export function tradeServiceExample(slug: string) {
  const example = examples.find((item) => item.slug === slug);
  return example && { ...example, src: `/pins/samples/${example.slug}.jpg` };
}
