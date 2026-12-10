import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { fraunces } from "@/components/studio/fonts";
import { StudioFooter } from "@/components/studio/studio-footer";
import { StudioNav } from "@/components/studio/studio-nav";
import { StudioRoot } from "@/components/studio/studio-spell";
import { AutoRefresh } from "@/components/tools/auto-refresh";
import { FreeAuditReportView } from "@/components/tools/free-audit-report";
import { appUrl } from "@/lib/ads/billing-stripe";
import { loadFreeAuditReport } from "@/lib/growth/free-audit-server";
import "@/components/studio/studio.css";

export const dynamic = "force-dynamic";
// A private link: never indexed.
export const metadata: Metadata = { title: "Your free account audit", robots: { index: false, follow: false } };

export default async function FreeAuditReportPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const report = await loadFreeAuditReport(token).catch(() => null);
  if (!report) notFound();
  return (
    <StudioRoot className={`${fraunces.variable} min-h-screen bg-[#0c0820]`}>
      <StudioNav signedIn={false} />
      <main className="px-4 pb-20 sm:px-6">
        <header className="mx-auto max-w-3xl pt-10 text-center sm:pt-14">
          <h1 className="font-display text-balance text-[2rem] font-medium leading-[1.05] tracking-[-0.025em] sm:text-4xl">Your free account audit</h1>
          <p className="mt-3 text-sm text-muted-foreground">{report.website}</p>
        </header>
        <div className="mx-auto mt-8 max-w-3xl">
          {report.status === "pending" ? (
            <p role="status" className="glass rounded-2xl p-5 text-center text-sm text-muted-foreground">Reading your Page&apos;s ads from Meta&apos;s Ad Library… this page updates by itself. We also emailed you this link.<AutoRefresh ms={4000} /></p>
          ) : <FreeAuditReportView r={report} base={appUrl()} />}
        </div>
      </main>
      <StudioFooter />
    </StudioRoot>
  );
}
