// /dashboard for an ads customer: one short page, one button. Their work lives in /ads/app; this page only points there
// (plus their brands and their saved ads). People with testimonial videos never see it (see lib/hub/customer-kind.ts).
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { primaryActionClass, textLinkClass } from "@/components/ui/action-styles";
import { ADS_HOME } from "@/lib/hub/customer-kind";

export function AdsHubHome() {
  return (
    <div className="mx-auto w-full max-w-2xl space-y-8 sm:pt-6">
      <PageHeader title="Your ads live here" description="Make new ads from your website, or open the ones you already made." />
      <div className="glass rounded-3xl p-6 sm:p-8">
        <Link href={ADS_HOME} className={`${primaryActionClass} w-full sm:w-auto`}>
          Go to my ads <ArrowRight aria-hidden className="size-4" />
        </Link>
        <div className="mt-3 flex flex-wrap gap-x-6">
          <Link href="/ads/brands" className={textLinkClass}>Your brands</Link>
          <Link href="/dashboard/library" className={textLinkClass}>All my ads</Link>
        </div>
      </div>
    </div>
  );
}
