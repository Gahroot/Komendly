import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { prisma } from "@/lib/prisma";
import { OPS_ACTION_EVENT, OPS_AGENT_FLAG, OPS_AGENT_HEARTBEAT, OPS_AGENT_RUN_EVENT, OPS_SUMMARY_EVENT, OPS_TASK_EVENT, OPS_TASK_UPDATE_EVENT } from "@/lib/ops/agent/contract";
import { AdminAdsShell } from "../_components/admin-ads-shell";

export const dynamic = "force-dynamic";

const o = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const s = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : JSON.stringify(v));
const ts = (d: Date) => d.toISOString().slice(0, 16).replace("T", " ");

/** Server-only: start of the 14-day window (kept out of render for react-hooks/purity). */
async function windowStart(): Promise<Date> {
  return new Date(new Date().getTime() - 14 * 86_400_000);
}

export default async function AdminOpsAgentPage() {
  return (
    <AdminAdsShell title="Ozzy Ops agent" description="Ops tasks (support, delivery, incidents, owner alerts, code fixes) and what the agent decided. Dry runs are marked DRY: nothing was sent or changed.">
      <OpsAgent />
    </AdminAdsShell>
  );
}

async function OpsAgent() {
  const since = await windowStart();
  const [flag, hb, tasks, runs, actions, updates, summaries, money] = await Promise.all([
    prisma.adsFeatureFlag.findUnique({ where: { key: OPS_AGENT_FLAG } }),
    prisma.engineHeartbeat.findUnique({ where: { id: OPS_AGENT_HEARTBEAT } }),
    prisma.adsEvent.findMany({ where: { name: OPS_TASK_EVENT, createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: 150 }),
    prisma.adsEvent.findMany({ where: { name: OPS_AGENT_RUN_EVENT, createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: 300 }),
    prisma.adsEvent.findMany({ where: { name: OPS_ACTION_EVENT, createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: 80 }),
    prisma.adsEvent.findMany({ where: { name: OPS_TASK_UPDATE_EVENT, createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: 100 }),
    prisma.adsEvent.findMany({ where: { name: OPS_SUMMARY_EVENT }, orderBy: { createdAt: "desc" }, take: 3 }),
    prisma.adsEvent.findMany({ where: { name: { in: ["ops_refund_result", "ops_goodwill_result"] }, createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: 20 }),
  ]);
  const meta = o(hb?.meta);
  const lastRun = new Map<string, Record<string, unknown> & { at: Date }>();
  for (const r of runs) { const p = o(r.props); const k = s(p.key); if (!lastRun.has(k)) lastRun.set(k, { ...p, at: r.createdAt }); }
  const lastUpdate = new Map<string, Record<string, unknown>>();
  for (const u of updates) { const p = o(u.props); const k = s(p.key); if (!lastUpdate.has(k)) lastUpdate.set(k, p); }
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader><CardTitle>Status</CardTitle></CardHeader>
        <CardContent className="text-sm space-y-1">
          <p>Flag <code>{OPS_AGENT_FLAG}</code>: <Badge variant={flag?.enabled ? "default" : "secondary"}>{flag?.enabled ? "on" : "off"}</Badge>{" "}
            mode: <Badge variant="outline">{meta.dry === false ? "LIVE" : "DRY"}</Badge>{" "}re-route: <Badge variant="outline">{meta.reroute === true ? "on" : "off"}</Badge></p>
          <p className="text-muted-foreground">Last tick {hb ? ts(hb.updatedAt) : "never"}: {hb?.message ?? ""}</p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Tasks ({tasks.length})</CardTitle></CardHeader>
        <CardContent className="space-y-3 text-sm">
          {tasks.map((t) => {
            const p = o(t.props); const run = lastRun.get(s(p.key)); const up = lastUpdate.get(s(p.key));
            const reply = o(run?.reply);
            const verdicts = Array.isArray(reply.verdicts) ? (reply.verdicts as Record<string, unknown>[]) : [];
            return (
              <div key={t.id} className="border rounded p-3 space-y-1">
                <div className="flex flex-wrap gap-2 items-center">
                  <Badge variant="outline">{s(p.kind)}</Badge><Badge variant="secondary">{s(p.severity)}</Badge>
                  <span className="font-medium">{s(p.title)}</span>
                  {s(p.email) && <span className="text-muted-foreground">{s(p.email)}</span>}
                  <span className="text-muted-foreground ml-auto">{ts(t.createdAt)}</span>
                </div>
                <p className="text-xs text-muted-foreground">{s(p.key)}</p>
                {run && <p><Badge>{s(run.status)}</Badge> {run.dry === true && <Badge variant="outline">DRY</Badge>} {s(run.summary)}</p>}
                {up && <p>ops-coder: <Badge variant="outline">{s(up.status)}</Badge> {s(up.note).slice(0, 200)} {s(up.commit)}</p>}
                {reply.text ? (
                  <details><summary className="cursor-pointer">Reply to {s(reply.to)} ({reply.sent ? "sent" : "not sent"}); verifier: {verdicts.map((v) => (v.ok ? "pass" : "fail")).join(" → ")}</summary>
                    <pre className="whitespace-pre-wrap bg-muted p-2 rounded text-xs">{s(reply.text)}</pre>
                    {verdicts.map((v, i) => <pre key={i} className="whitespace-pre-wrap text-xs">{`attempt ${s(v.attempt)} lint: ${s(v.lint)}\n${(Array.isArray(v.claims) ? (v.claims as Record<string, unknown>[]) : []).map((c) => `- [${s(c.verdict)}] ${s(c.claim)} ← ${s(c.supportedBy)}${c.why ? ` (${s(c.why)})` : ""}`).join("\n")}`}</pre>)}
                  </details>
                ) : null}
                {run && Array.isArray(run.actions) && (run.actions as Record<string, unknown>[]).length > 0 && (
                  <p className="text-xs">actions: {(run.actions as Record<string, unknown>[]).map((a) => `${s(a.tool)}${a.blocked ? ` [blocked: ${s(a.blocked).slice(0, 80)}]` : a.dry ? " (dry)" : ""}`).join(", ")}</p>
                )}
              </div>
            );
          })}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Recent actions</CardTitle></CardHeader>
        <CardContent className="text-xs space-y-1">
          {actions.map((a) => { const p = o(a.props); return <p key={a.id}>{ts(a.createdAt)} <b>{s(p.tool)}</b> {p.dry === true ? "DRY " : ""}{p.blocked ? `BLOCKED: ${s(p.blocked).slice(0, 120)}` : s(p.result).slice(0, 160)} <span className="text-muted-foreground">{s(p.key)}</span></p>; })}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Money executor</CardTitle></CardHeader>
        <CardContent className="text-xs space-y-1">
          {money.length === 0 && <p className="text-muted-foreground">No refunds or goodwill executed.</p>}
          {money.map((m) => { const p = o(m.props); return <p key={m.id}>{ts(m.createdAt)} {m.name} <b>{s(p.status)}</b> {s(p.note)} {s(p.taskKey)}</p>; })}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Daily summaries</CardTitle></CardHeader>
        <CardContent className="text-xs space-y-3">
          {summaries.map((m) => { const p = o(m.props); return <div key={m.id}><p><b>{s(p.subject)}</b> ({p.sent ? "sent" : "not sent"})</p><pre className="whitespace-pre-wrap">{s(p.text)}</pre></div>; })}
        </CardContent>
      </Card>
    </div>
  );
}
