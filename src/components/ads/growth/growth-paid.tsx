"use client";
// Owner-confirmed payment: amount, date, optional proof. Plain = the owner's word; a bank record (wire reference / last 4 /
// date) is kept so a bank-feed connection can match it later. Both are shown as "You entered", never as verified.
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { teamFetch } from "@/components/ads/team/team-app";

export const PAID_HELP = "Saved as owner-entered: it shows under \"You entered\", never as verified.";

export function MarkPaidForm({ opportunityId, onDone }: { opportunityId: string; onDone: () => Promise<void> }) {
  const today = new Date().toISOString().slice(0, 10);
  const [f, setF] = useState({ value: "", paidOn: today, bank: false, bankReference: "", accountLast4: "", note: "", fileRef: "" });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((x) => ({ ...x, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));
  const id = (k: string) => `paid-${opportunityId}-${k}`;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const body = {
      outcome: "paid", value: f.value, paidOn: f.paidOn || null, proofType: f.bank ? "bank_record" : "owner_entered", note: f.note || null, fileRef: f.fileRef || null,
      bankReference: f.bank ? f.bankReference || null : null, accountLast4: f.bank ? f.accountLast4 || null : null,
    };
    const res = await teamFetch(`/api/ads/growth/opportunities/${opportunityId}`, { method: "POST", body: JSON.stringify(body) });
    setBusy(false);
    if (res.ok) toast.success("Payment saved as owner-entered."); else toast.error(res.error);
    if (res.ok) await onDone();
  };
  return (
    <form className="space-y-2 rounded-md border border-border p-2 text-sm" onSubmit={submit}>
      <div className="grid grid-cols-2 gap-2">
        <div><Label htmlFor={id("v")}>Amount ($)</Label><Input id={id("v")} inputMode="decimal" required value={f.value} onChange={set("value")} placeholder="30,000" /></div>
        <div><Label htmlFor={id("d")}>Date received</Label><Input id={id("d")} type="date" max={today} value={f.paidOn} onChange={set("paidOn")} /></div>
      </div>
      <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={f.bank} onChange={set("bank")} />It landed in my bank (wire / ACH): add the bank&apos;s record</label>
      {f.bank && (
        <div className="grid grid-cols-2 gap-2">
          <div><Label htmlFor={id("r")}>Wire / transfer reference</Label><Input id={id("r")} value={f.bankReference} onChange={set("bankReference")} maxLength={120} placeholder="optional" /></div>
          <div><Label htmlFor={id("l")}>Account last 4</Label><Input id={id("l")} inputMode="numeric" pattern="\d{4}" maxLength={4} value={f.accountLast4} onChange={set("accountLast4")} placeholder="optional" /></div>
        </div>
      )}
      <div><Label htmlFor={id("n")}>Note (optional)</Label><Input id={id("n")} value={f.note} onChange={set("note")} maxLength={500} /></div>
      <div><Label htmlFor={id("f")}>Proof file or link (optional)</Label><Input id={id("f")} value={f.fileRef} onChange={set("fileRef")} maxLength={500} placeholder="e.g. remittance PDF name or a link" /></div>
      <p className="text-xs text-muted-foreground">{PAID_HELP}</p>
      <Button type="submit" size="sm" className="min-h-10" disabled={busy || !f.value.trim()}>{busy ? <Loader2 className="size-4 animate-spin" /> : null}Save payment</Button>
    </form>
  );
}
