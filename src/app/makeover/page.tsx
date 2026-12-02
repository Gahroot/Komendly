import type { Metadata } from "next";
import Link from "next/link";
import { HubShell } from "@/components/hubs/hub-shell";

export const metadata: Metadata = {
  title: "Free ad makeover",
  description: "Make free ads from your own website with Komendly.",
  alternates: { canonical: "/makeover" },
  robots: { index: false },
};

// No automatic worker fulfils makeover requests (a person would have to do each by hand), so the request form and its
// "within 2 business days" promise are off. The form code and the take-down page stay for makeovers already published.
export default function Page() {
  return (
    <HubShell title="Free ad makeover" lead="We are not taking makeover requests right now. You can still make your own free ads from your website.">
      <p><Link className="underline" href="/free-ads">Make my free ads</Link></p>
      <div className="mt-10 space-y-3 text-sm text-muted-foreground">
        <p>Already running an ad? Try <Link className="underline" href="/rescue">ad rescue</Link>. Want to remove something? <Link className="underline" href="/makeover/takedown">Take-down request</Link>.</p>
      </div>
    </HubShell>
  );
}
