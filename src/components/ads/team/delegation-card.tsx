"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatMoney } from "@/lib/ads/team/contracts";
import { delegationConsentText, type DelegationCandidate, type DelegationView } from "@/lib/ads/team/delegation";
import { adAccountNameFromText, type TeamStatus } from "@/lib/ads/team/rules";
import { teamFetch } from "./team-app";

interface Data { delegations: DelegationView[]; candidates: DelegationCandidate[] | null; candidatesError?: string; currency: string; maxDailyCeilingMinor: number }
const URL = "/api/ads/team/authorize/delegations";
const STATE_LABEL: Record<string, string> = {
  pending: "Starting", running: "Looking after it", capped: "Paused: monthly limit", held: "Paused by the team", owner_paused: "You paused it in Ads Manager",
  blocked: "Needs attention", released: "Handed back", gone: "No longer in Meta",
};

/** Owner-only: hand an existing Meta campaign to the team (consent), or take it back. Only a signed-in person can do this. */
export function DelegationCard({ status, showList = true }: { status: TeamStatus; showList?: boolean }) {
  const m = status.mandate!;
  const [data, setData] = useState<Data | null>(null);
  const [pick, setPick] = useState("");
  const [ceiling, setCeiling] = useState("");
  const [keep, setKeep] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await teamFetch<Data>(URL, { cache: "no-store" });
    if (r.ok) setData(r.data);
  }, []);
  useEffect(() => {
    let alive = true;
    void teamFetch<Data>(URL, { cache: "no-store" }).then((r) => { if (alive && r.ok) setData(r.data); });
    return () => { alive = false; };
  }, []);

  if (!status.isOwner || m.status !== "active") return null;
  const cand = data?.candidates?.find((c) => c.id === pick);
  const ceilingMinor = Math.round(Number(ceiling.replace(/[$,\s]/g, "")) * 100);
  const text = cand && Number.isFinite(ceilingMinor) && ceilingMinor > 0
    ? delegationConsentText({ campaignName: cand.name || cand.id, campaignId: cand.id, adAccountName: adAccountNameFromText(m.authorizationText) ?? m.adAccountId, businessName: status.businessName, dailyBudgetCeilingMinor: ceilingMinor, monthlyLimitMinor: m.monthlyLimitMinor, currency: m.currency, keepRunningOnCancel: keep })
    : null;
  const shown = (data?.delegations ?? []).filter((d) => d.status !== "revoked"); // ended ones live in the activity feed

  const submit = async () => {
    if (!cand || !text) return;
    setBusy(true); setError(null);
    const r = await teamFetch(URL, { method: "POST", body: JSON.stringify({ metaCampaignId: cand.id, dailyBudgetCeiling: ceilingMinor / 100, keepRunningOnCancel: keep, agreed: true, consentText: text }) });
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    toast.success("Handed over. The team starts looking after it within about 15 minutes.");
    setPick(""); setCeiling(""); setKeep(false); setAgreed(false);
    await load();
  };
  const act = async (id: string, body: Record<string, unknown>, ok: string) => {
    setBusy(true);
    const r = await teamFetch(URL, { method: "PATCH", body: JSON.stringify({ id, ...body }) });
    setBusy(false);
    if (!r.ok) toast.error(r.error); else toast.success(ok);
    await load();
  };

  return (
    <Card className="gap-2">
      <CardHeader>
        <CardTitle className="text-base">Campaigns you already run in Meta</CardTitle>
        <CardDescription>Optionally let the team look after a campaign you made yourself. It only ever touches the ones you hand over here, stays inside your monthly limit and the daily ceiling you set, and never raises a budget.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5 text-sm">
        {showList && shown.length > 0 && (
          <ul className="divide-y divide-border">
            {shown.map((d) => (
              <li key={d.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-0.5">
                  <p className="font-medium">{d.campaignName ?? d.metaCampaignId}</p>
                  <p className="text-xs text-muted-foreground">{d.status === "revoking" ? "Taking it back: the team pauses it first" : STATE_LABEL[d.state] ?? d.state} · up to {formatMoney(d.dailyBudgetCeilingMinor, m.currency)} a day · {d.keepRunningOnCancel ? "keeps running if you cancel" : "pauses if you cancel"}</p>
                  {d.stateReason && d.status === "active" && <p className="text-xs text-muted-foreground">{d.stateReason}</p>}
                </div>
                {d.status === "active" && (
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" size="sm" disabled={busy} onClick={() => void act(d.id, { action: "keep_running", keepRunningOnCancel: !d.keepRunningOnCancel }, "Saved.")}>{d.keepRunningOnCancel ? "Pause it if I cancel" : "Keep it running if I cancel"}</Button>
                    <Button variant="ghost" size="sm" disabled={busy} onClick={() => { if (window.confirm("Take this campaign back? The team pauses it first (unless you chose to keep it running), then lets go.")) void act(d.id, { action: "revoke" }, "Taking it back."); }}>Take it back</Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}

        {data?.candidatesError && <p className="text-muted-foreground" role="status">{data.candidatesError}</p>}
        {data?.candidates && (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="text-muted-foreground">Campaign</span>
                <select className="h-9 w-full rounded-md border border-input bg-background px-2" value={pick} onChange={(e) => { setPick(e.target.value); setAgreed(false); }}>
                  <option value="">Choose a campaign…</option>
                  {data.candidates.map((c) => <option key={c.id} value={c.id} disabled={!c.eligible}>{c.name || c.id}{c.eligible ? "" : ` (${c.reason})`}</option>)}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-muted-foreground">Most the team may spend on it per day ({m.currency}, up to {formatMoney(data.maxDailyCeilingMinor, m.currency)})</span>
                <input className="h-9 w-full rounded-md border border-input bg-background px-2" inputMode="decimal" value={ceiling} onChange={(e) => { setCeiling(e.target.value); setAgreed(false); }} placeholder="e.g. 20" />
              </label>
            </div>
            <label className="flex cursor-pointer items-start gap-3">
              <input type="checkbox" className="mt-1 size-4 shrink-0" checked={keep} onChange={(e) => { setKeep(e.target.checked); setAgreed(false); }} />
              <span>If I cancel or stop the team, keep this campaign running. (Off: the team pauses it first.)</span>
            </label>
            {text && (
              <>
                <blockquote className="rounded-xl border border-[var(--studio-gold)]/40 bg-[var(--studio-gold)]/5 p-4 text-sm leading-relaxed">{text}</blockquote>
                <label className="flex cursor-pointer items-start gap-3">
                  <input type="checkbox" className="mt-1 size-5 shrink-0 accent-[var(--studio-gold)]" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
                  <span>I agree to the text above.</span>
                </label>
              </>
            )}
            {error && <p className="text-destructive" role="alert">{error}</p>}
            <Button className="spellbar__cta" disabled={!agreed || !text || busy} onClick={() => void submit()}>{busy && <Loader2 className="animate-spin" />}Hand it to the team</Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
