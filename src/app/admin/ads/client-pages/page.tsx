import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getAdminUser } from "@/lib/ads/billing-auth";
import { listPages, livePage, newestPage } from "@/lib/client-pages/server";
import { AdminEmpty } from "../../_components/admin-empty";
import { AdminAdsShell } from "../_components/admin-ads-shell";
import { CreatePage, EditPage } from "./_components/page-forms";

export const dynamic = "force-dynamic";

export default async function ClientPagesPage({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  if (!(await getAdminUser())) return null;
  const { edit } = await searchParams;
  const [current, isLive, pages] = edit
    ? [...(await Promise.all([newestPage(edit), livePage(edit)])), []] as const
    : [null, null, await listPages()] as const;
  return (
    <AdminAdsShell title="Client pages" description="Landing pages for your done-for-you clients, in their brand.">
      {current ? (
        <EditPage key={`${current.page.slug}-${current.savedAt.getTime()}`} initial={current.page} live={Boolean(isLive)} />
      ) : (
        <>
          <Card><CardHeader><CardTitle>Make a page</CardTitle></CardHeader><CardContent><CreatePage /></CardContent></Card>
          <Card>
            <CardHeader><CardTitle>Your pages</CardTitle></CardHeader>
            <CardContent>
              {pages.length === 0 ? <AdminEmpty>No pages yet. Paste a client&apos;s website above to make the first one.</AdminEmpty> : (
                <ul className="divide-y divide-border">
                  {pages.map((p) => (
                    <li key={p.page.slug} className="flex flex-wrap items-center gap-3 py-3">
                      <Link className="font-medium underline underline-offset-4" href={`/admin/ads/client-pages?edit=${p.page.slug}`}>{p.page.name}</Link>
                      <Badge variant={p.live ? "default" : "outline"}>{p.live ? "Live" : "Not live"}</Badge>
                      <span className="text-sm text-muted-foreground">{p.leads} {p.leads === 1 ? "lead" : "leads"}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </AdminAdsShell>
  );
}
