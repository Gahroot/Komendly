// Every word the brand profile page shows for its sections and fields, in one place so it can be read (and tested) as plain owner words.
// The ids on the right of each mapping (primary, bg, testimonial...) are what is saved; only the words change.

export const BRAND_SECTIONS = {
  look: { title: "Look", help: "Your logo, colours and fonts. Ozzy uses them so your ads look like your business." },
  about: { title: "About your business", help: "What you sell, who you sell to and how you sound. Ozzy writes your ad words from this." },
  facts: { title: "Facts your ads may use", help: "Ozzy only says what is listed here, and each item links to the page on your site that says it." },
} as const;

export const BRAND_FIELDS = {
  name: { label: "Business name", help: "How your name is written on your ads." },
  colors: { label: "Colours", help: "Tap a colour to change it. Ozzy uses these on your ads." },
  fonts: { label: "Fonts", help: "The style of lettering for your headlines and text." },
  logo: { label: "Logo", help: "Ozzy puts this on your ads. If it isn't yours, add your own." },
  mainOffer: { label: "What you sell", help: "Your main product or service. Your ads lead with it." },
  audience: { label: "Who you sell to", help: "The people your ads talk to." },
  voice: { label: "How you sound", help: "A few words for your style, like friendly or professional. Your ad words follow it." },
  landingPage: { label: "Page people go to", help: "The page people land on when they tap an ad." },
  pains: { label: "Problems your customers have", help: "What your customers struggle with, in their own words. Ads can speak to these." },
  proof: { label: "Reasons to trust you", help: "Reviews, results and awards from your site. Only add words your customers really said." },
  facts: { label: "Things your ads may say", help: "Ads only say what is on this list." },
} as const;

/** The help line under "Logo": says plainly when there is none. */
export function logoHelp(hasLogo: boolean): string {
  return hasLogo ? BRAND_FIELDS.logo.help : "We didn't find a logo, so your ads use your business name. Add yours to put it on your ads.";
}

export const PROOF_EMPTY = "No reviews or results found on your site. Add a real one from a customer if you have it.";

/** Colour roles as saved (left) and as an owner reads them (right). */
export const COLOR_ROLES: ReadonlyArray<{ id: string; label: string }> = [
  { id: "primary", label: "Main colour" },
  { id: "secondary", label: "Second colour" },
  { id: "accent", label: "Accent" },
  { id: "bg", label: "Background" },
  { id: "text", label: "Text" },
];

export function colorRoleLabel(role: string): string {
  const known = COLOR_ROLES.find((r) => r.id === role);
  if (known) return known.label;
  const t = role.trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : "Colour";
}

export const FONT_ROLES: ReadonlyArray<{ id: string; label: string }> = [
  { id: "heading", label: "Headlines" },
  { id: "body", label: "Body text" },
];

export function fontRoleLabel(role: string): string {
  const known = FONT_ROLES.find((r) => r.id === role);
  if (known) return known.label;
  const t = role.trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : "Text";
}

export const PROOF_KIND_LABELS: Record<string, string> = {
  testimonial: "Customer review",
  stat: "Number or result",
  logo: "Customer logo",
  award: "Award",
  other: "Other",
};

/** Words that mean nothing to a shop owner. None may appear in a section title or a helper line on the page. */
export const JARGON = /\b(pains?|proof|claims?|personas?|awareness|tone vector|differentiators?|agent|landing page|hex|role|runs?|vector|funnel|ICP|CTA|CTR|KPI|schema|metadata|payload)\b/i;
