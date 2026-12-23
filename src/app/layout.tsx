import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Script from "next/script";
import { Suspense } from "react";
import { MetaPixel } from "@/components/analytics/meta-pixel";
import { metaPixelSnippet } from "@/lib/analytics/meta-pixel-id";
import "./globals.css";
import { Providers } from "@/components/providers";
import { resolveAuthor } from "@/lib/authors";
import { graph, jsonLdString, organizationJsonLd, websiteJsonLd } from "@/lib/seo/jsonld";

const geistSans = Geist({
  subsets: ["latin"],
  variable: "--font-geist-sans",
});

const geistMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-geist-mono",
});

const siteConfig = {
  name: "Komendly",
  tagline: "Your AI ad department. Fresh ads every week.",
  description: "Paste your store or website and Ozzy, your AI ad department, makes your Facebook, Instagram and Google ads, sets them up in your own ad accounts and tells you what's working. You approve. 10 free ads and a free account audit, no card required.",
  url: "https://www.komendly.com",
  twitterHandle: "@komendly",
};

export const metadata: Metadata = {
  metadataBase: new URL(siteConfig.url),
  title: {
    default: `${siteConfig.name} - ${siteConfig.tagline}`,
    template: `%s | ${siteConfig.name}`,
  },
  description: siteConfig.description,
  keywords: [
    "AI ad department",
    "AI marketing department",
    "free Facebook ads audit",
    "AI ad generator",
    "website to ads",
    "AI ad creative",
    "Facebook ad generator",
    "Instagram ad maker",
    "Meta ads creative",
    "on-brand ads",
    "animated ads",
    "ad creative for small business",
    "ads for online stores",
    "Shopify ad generator",
    "awareness stage ads",
  ],
  authors: [{ name: siteConfig.name, url: siteConfig.url }],
  creator: siteConfig.name,
  publisher: siteConfig.name,
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
  openGraph: {
    type: "website",
    locale: "en_US",
    url: siteConfig.url,
    siteName: siteConfig.name,
    title: `${siteConfig.name} - ${siteConfig.tagline}`,
    description: siteConfig.description,
  },
  twitter: {
    card: "summary_large_image",
    title: `${siteConfig.name} - ${siteConfig.tagline}`,
    description: siteConfig.description,
    creator: siteConfig.twitterHandle,
    site: siteConfig.twitterHandle,
  },
  category: "Software",
  classification: "Business Software",
};

// Site-wide JSON-LD. Product-specific data lives on its page (/ and /testimonials).
const jsonLd = graph(organizationJsonLd(resolveAuthor(null)), websiteJsonLd(siteConfig.description));

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Resource hints for performance */}
        <link rel="dns-prefetch" href="https://www.googletagmanager.com" />
        <link rel="dns-prefetch" href="https://www.google-analytics.com" />
        <link rel="preconnect" href="https://player.vimeo.com" />
        <link rel="dns-prefetch" href="https://www.youtube.com" />


        {/* Web app manifest for PWA */}
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        <meta name="theme-color" media="(prefers-color-scheme: dark)" content="#0c0820" />
        <meta name="theme-color" media="(prefers-color-scheme: light)" content="#0c0820" />
        <meta name="apple-mobile-web-app-title" content="Komendly" />

        {/* Performance hints */}
        <meta httpEquiv="x-ua-compatible" content="ie=edge" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />

        {/* In <head>, not after hydration: ad clicks that leave while the JS loads still count as landing page views */}
        <script dangerouslySetInnerHTML={{ __html: metaPixelSnippet() }} />
        <Script
          src="https://www.googletagmanager.com/gtag/js?id=G-THCR5EQWY2"
          strategy="lazyOnload"
        />
        <Script id="google-analytics" strategy="afterInteractive">
          {`
            window.dataLayer = window.dataLayer || [];
            function gtag(){dataLayer.push(arguments);}
            gtag('js', new Date());
            gtag('config', 'G-THCR5EQWY2');
          `}
        </Script>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLdString(jsonLd) }}
        />
      </head>
      <body className={`${geistSans.variable} ${geistMono.variable} font-sans antialiased`}>
        <Providers>{children}</Providers>
        <Suspense fallback={null}>
          <MetaPixel />
        </Suspense>
      </body>
    </html>
  );
}
