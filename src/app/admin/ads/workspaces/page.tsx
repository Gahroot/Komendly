import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate } from "@/lib/ads/billing-format";
import { loadInternalIds } from "@/lib/internal-accounts";
import { prisma } from "@/lib/prisma";
import { AdminAdsShell } from "../_components/admin-ads-shell";
import { AdminEmpty } from "../../_components/admin-empty";

export const dynamic = "force-dynamic";

export default async function AdminAdsWorkspacesPage({ searchParams }: { searchParams: Promise<{ all?: string }> }) {
  const showAll = (await searchParams).all === "1";
  return (
    <AdminAdsShell title="Workspaces" description="Most recently active workspaces.">
      <Workspaces showAll={showAll} />
    </AdminAdsShell>
  );
}

async function Workspaces({ showAll }: { showAll: boolean }) {
  const hidden = showAll ? [] : (await loadInternalIds()).workspaceIds;
  const rows = await prisma.adsWorkspace.findMany({
    where: showAll ? {} : { id: { notIn: hidden } },
    orderBy: { updatedAt: "desc" },
    take: 200,
    include: { _count: { select: { runs: true, abuseFlags: true } } },
  });
  return (
    <Card>
      <CardContent>
        <p className="mb-3 text-sm text-muted-foreground">
          {showAll ? "Showing everything. " : `${hidden.length} spam and test workspaces hidden. `}
          <Link className="underline hover:text-foreground" href={showAll ? "/admin/ads/workspaces" : "/admin/ads/workspaces?all=1"}>{showAll ? "Hide spam and test" : "Show them"}</Link>
        </p>
        <Table>
          <TableHeader>
            <TableRow><TableHead>Workspace</TableHead><TableHead>Plan</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Credits</TableHead><TableHead className="text-right">Runs</TableHead><TableHead className="text-right">Flags</TableHead><TableHead>Created</TableHead></TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((w) => (
              <TableRow key={w.id}>
                <TableCell>
                  <Link className="hover:underline" href={`/admin/ads/workspaces/${w.id}`}>{w.name}</Link>
                  {w.suspendedAt && <Badge variant="destructive" className="ml-2">suspended</Badge>}
                </TableCell>
                <TableCell>{w.adsPlan}</TableCell>
                <TableCell className="text-muted-foreground">{w.subscriptionStatus}</TableCell>
                <TableCell className="text-right tabular-nums">{w.creditBalance}</TableCell>
                <TableCell className="text-right tabular-nums">{w._count.runs}</TableCell>
                <TableCell className="text-right tabular-nums">{w._count.abuseFlags}</TableCell>
                <TableCell className="text-muted-foreground">{formatDate(w.createdAt)}</TableCell>
              </TableRow>
            ))}
            {rows.length === 0 && <TableRow><TableCell colSpan={7}><AdminEmpty>No workspaces yet. &apos;s show up here.</AdminEmpty></TableCell></TableRow>}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
