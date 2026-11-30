// Regulated niches (pure): spot businesses whose ads touch Meta's personal-attributes rule (health, insurance, money)
// and the plain facts the success program may tell them. Facts only: source Meta Advertising Standards,
// "Privacy violations and personal attributes" (checked 30 Nov 2026). Never legal advice, never a promise of approval.
export type Niche = "insurance_health" | "health" | "finance" | null;

const RULES: { niche: Exclude<Niche, null>; re: RegExp }[] = [
  { niche: "insurance_health", re: /\b(medicare|medigap|medicaid|health insurance|life insurance|final expense|insurance agen(t|cy)|insurance)\b/i },
  { niche: "health", re: /\b(clinic|dental|dentist|medical|therapy|therapist|chiropract\w*|weight loss|pharmacy|med ?spa|counsel(l)?ing)\b/i },
  { niche: "finance", re: /\b(mortgage|loans?|credit repair|debt|bankruptcy|tax (relief|resolution))\b/i },
];

export function detectNiche(text: string): Niche {
  for (const r of RULES) if (r.re.test(text)) return r.niche;
  return null;
}

export interface NicheFact { id: string; text: string }

export function nicheFacts(n: Niche): NicheFact[] {
  if (!n) return [];
  const base: NicheFact[] = [
    { id: "niche.personal_attributes", text: "Meta's advertising rules do not allow ads that assert or imply that the viewer has a personal attribute, such as their age, a health condition or their financial situation. Ads should describe the product or service, not the person seeing it." },
    { id: "niche.questions", text: "Questions that tell the viewer they have an attribute (for example \"Do you have diabetes?\" or \"Are you bankrupt?\") are not allowed by Meta; \"you\" is fine when it does not point at a personal attribute." },
    { id: "niche.qc", text: "Before an ad is marked ready, Komendly's review step checks its text and image for wording that points at the viewer's personal attributes." },
    { id: "niche.meta_decides", text: "Meta reviews every ad itself. Komendly cannot promise that Meta will approve an ad." },
  ];
  if (n === "insurance_health") base.push({ id: "niche.medicare_wording", text: "For Medicare and insurance ads, safer wording describes the service, for example \"Medicare Supplement plans explained\" or \"How Medigap plans differ\", instead of lines that point at the viewer such as \"Are you on Medicare?\" or \"Turning 65?\"." });
  return base;
}
