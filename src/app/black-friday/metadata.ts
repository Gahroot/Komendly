import type { Metadata } from "next";
import { isBfcmActive } from "@/lib/ads/bfcm";
import { FREE_TRIAL_ADS } from "@/lib/ads/bonus-access";

/** Sale wording only while the offer runs (same clock as the page body); a neutral free-pack title after it ends. */
export function blackFridayMetadata(now: Date = new Date()): Metadata {
  const active = isBfcmActive(now);
  return {
    title: active ? `Cyber Week: ${FREE_TRIAL_ADS} free ads from your website` : `${FREE_TRIAL_ADS} free ads from your website`,
    description: active
      ? `Paste your website. Get ${FREE_TRIAL_ADS} ready-to-post ads free, no card. Cyber Week prices on what comes next, until Friday.`
      : `Paste your website. Get ${FREE_TRIAL_ADS} ready-to-post ads free, no card.`,
    alternates: { canonical: "/black-friday" },
    robots: { index: false, follow: true },
  };
}
