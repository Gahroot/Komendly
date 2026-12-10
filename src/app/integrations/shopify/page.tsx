import type { Metadata } from "next";
import Link from "next/link";
import { CtaButton } from "@/components/ad-examples/parts";
import { Cards, Faq, FinalCta, Hero, LINK, Prompts, Section, Shell, Steps } from "@/components/integrations/parts";
import { INTEGRATION_STATUS, statusLine } from "@/lib/integrations";
import { faqJsonLd, graph, jsonLdString } from "@/lib/seo/jsonld";
import { PUBLIC_OFFER } from "@/lib/ads/public-offer";
import { SITE_URL } from "@/lib/site";

const STATUS = INTEGRATION_STATUS.shopify;
const TITLE = "Shopify Ad Creative Generator for Facebook and Instagram";
const DESCRIPTION = `Turn a Shopify product page into Facebook and Instagram ad creatives. ${PUBLIC_OFFER.freeAds} free ads, no card. ${STATUS.listed ? "Install from Shopify." : "Shopify app in review; try your store URL today."}`;

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: "/integrations/shopify" },
  openGraph: { title: TITLE, description: DESCRIPTION, url: "/integrations/shopify" },
};

const APP_DOES = [
  { title: "Reads your catalog, read-only", line: "The app asks for one permission, read_products. It pulls your shop name and description. It also pulls your most recently updated active products: title, description, product type, starting price and featured image." },
  { title: "Whole store or one product", line: "Make a pack about your whole store. Or pick one product and get ads built around it, its photo and its price." },
  { title: "Works before you launch", line: "It reads products through Shopify, not the storefront. So it works on password-protected stores, dev stores and shops that haven't opened yet." },
  { title: "Billed by Shopify", line: "Shopify bills you for paid plans in the app. Your first ad pack is free." },
];

const EXAMPLES = [
  "Whole store: a candle shop gets ads on its scent range, gifting angle and reviews pulled from its own site.",
  "One product: a bestselling linen shirt becomes feed and story ads using its product photo and starting price.",
  "Pre-launch: a password-protected store makes its launch ads before opening day, via the app.",
];

const FAQ = [
  { q: "Is there a Shopify app for Facebook ad creatives?", a: "Yes, Komendly: Ad Creatives. " + (STATUS.listed ? "You can install it from the Shopify App Store." : "It's in review for the Shopify App Store. Until it's listed, use the free ad pack on komendly.com. It makes the same ads from your store URL today.") },
  { q: "Does my myshopify.com store get its own free pack?", a: "Each myshopify.com subdomain is treated as a separate website. The free pack is still limited to one per website and device, and shared networks have a separate limit." },
  { q: "My store is password-protected. Can I still try it?", a: "The website version needs a public storefront. The Shopify app works with password-protected and dev stores. It reads products through Shopify instead of the website." },
  { q: "Does the free pack publish or run my ads?", a: "No. The free pack makes creatives and copy. Download them and post them yourself. It does not launch or manage a Meta campaign." },
  { q: "Will it change anything in my store?", a: "No. The app can only read products. It never edits your store, theme or orders." },
];

const jsonLd = jsonLdString(graph(faqJsonLd(FAQ, `${SITE_URL}/integrations/shopify`)));

export default function ShopifyIntegration() {
  return (
    <Shell jsonLd={jsonLd}>
      <Hero
        kicker={STATUS.listed ? "Shopify app" : "Shopify app · in review"}
        title="AI ad creatives for your Shopify store"
        intro={<p>Your product pages already have the photos, prices and words that sell. Komendly turns them into Facebook and Instagram ads that look like your brand. {statusLine("shopify")}</p>}
        cta={STATUS.listed && STATUS.directoryUrl ? <CtaButton href={STATUS.directoryUrl}>Install on Shopify</CtaButton> : <CtaButton href="/free-ads/online">Paste my store URL, free</CtaButton>}
      />
      <Section id="today-title" title="Get Shopify ads today">
        <Steps steps={[
          { title: "Copy your store address", body: <p>Use your own domain or your <code className="font-mono">yourstore.myshopify.com</code> address.</p> },
          { title: "Paste it into the free ad pack", body: <p>Go to <Link href="/free-ads/online" className={LINK}>free ads for online stores</Link> and paste the URL. Get {PUBLIC_OFFER.freeAds} creatives with no card required.</p> },
          { title: "Download and post them", body: <p>Review the ads, headlines and copy against your product page. Download the pack and use Meta Ads Manager to set up and launch your campaign.</p> },
        ]} />
      </Section>
      <Section id="app-title" title="What the Komendly: Ad Creatives app does">
        <Cards items={APP_DOES} />
      </Section>
      <Section id="examples-title" title="What stores make with it">
        <Prompts prompts={EXAMPLES} />
        <p className="mt-6 text-sm text-muted-foreground">See finished ads by industry in <Link href="/ad-examples" className={LINK}>ad examples</Link>, or ask for Shopify ads from a chat with <Link href="/integrations/chatgpt" className={LINK}>ChatGPT</Link> or <Link href="/integrations/claude" className={LINK}>Claude</Link>.</p>
      </Section>
      <p className="mx-auto max-w-5xl px-4 text-sm text-muted-foreground sm:px-6">Setting up a campaign? See the <Link href="/blog/shopify-facebook-ads-strategy" className={LINK}>Shopify Facebook ads guide</Link>. For weekly creatives, see <Link href="/pricing" className={LINK}>Ozzy pricing</Link>.</p>
      <Faq items={FAQ} />
      <FinalCta title="Your products, as ads." line="First pack free, no card." cta={<CtaButton href="/free-ads/online">Make my free ad pack</CtaButton>} />
    </Shell>
  );
}
