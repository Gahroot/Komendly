import type { Metadata } from "next";
import Link from "next/link";
import { fraunces } from "@/components/studio/fonts";
import { StudioFooter } from "@/components/studio/studio-footer";
import { StudioNav } from "@/components/studio/studio-nav";
import { StudioRoot } from "@/components/studio/studio-spell";
import { FreeAuditForm } from "@/components/tools/free-audit-form";
import { freeAuditEnabled } from "@/lib/growth/free-audit-server";
import { AUDIT_HONESTY } from "@/lib/growth/free-audit";
import "@/components/studio/studio.css";

export const dynamic = "force-dynamic";
const TITLE = "Free Facebook & Instagram account audit";
const DESC = "See what your live Facebook and Instagram ads and your website look like to a stranger, plus 3 sample ads. Free, no card, no account needed.";
export const metadata: Metadata = { title: TITLE, description: DESC, alternates: { canonical: "/free-audit" }, openGraph: { title: TITLE, description: DESC, url: "/free-audit" } };

export default async function FreeAuditPage() {
  const on = await freeAuditEnabled().catch(() => false);
  return (
    <StudioRoot className={`${fraunces.variable} min-h-screen bg-[#0c0820]`}>
      <StudioNav signedIn={false} />
      <main className="px-4 pb-20 sm:px-6">
        <header className="mx-auto max-w-3xl pt-10 text-center sm:pt-16">
          <h1 className="font-display text-balance text-[2.1rem] font-medium leading-[1.05] tracking-[-0.025em] sm:text-5xl">Free audit of your Facebook and Instagram ads</h1>
          <p className="mx-auto mt-5 max-w-2xl text-muted-foreground sm:text-lg">Type your website. In about a minute you get your live ads checked against local advertisers, what a stranger sees on your homepage, and 3 sample ads. No card.</p>
        </header>
        <section className="mx-auto mt-10 max-w-xl">
          {on ? <FreeAuditForm /> : <p role="status" className="glass rounded-2xl p-5 text-center text-sm text-muted-foreground">The free audit is taking a short break. Try the <Link className="underline" href="/tools/meta-ads-audit">Meta ads audit</Link> in the meantime.</p>}
        </section>
        <section className="mx-auto mt-12 max-w-xl text-sm text-muted-foreground" aria-label="What this audit can and can't see">
          <p>{AUDIT_HONESTY.adLibrary}</p>
          <p className="mt-2">{AUDIT_HONESTY.noAccount}</p>
        </section>
      </main>
      <StudioFooter />
    </StudioRoot>
  );
}
