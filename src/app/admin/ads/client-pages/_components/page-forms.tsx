"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { ClientPage } from "@/lib/client-pages/contract";

async function send(body: object): Promise<{ ok: boolean; slug?: string; usedAi?: boolean }> {
  try {
    const res = await fetch("/api/admin/client-pages", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = (await res.json().catch(() => ({}))) as { error?: string; slug?: string; usedAi?: boolean };
    if (!res.ok) toast.error(data.error ?? "That didn't work. Please try again.");
    return { ok: res.ok, ...data };
  } catch {
    toast.error("That didn't work. Check your connection and try again.");
    return { ok: false };
  }
}

export function CreatePage() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    const r = await send({ action: "create", ...Object.fromEntries(new FormData(e.currentTarget)) });
    setBusy(false);
    if (!r.ok || !r.slug) return;
    if (!r.usedAi) toast.warning("The writer was busy, so this draft only uses words from their website.");
    router.push(`/admin/ads/client-pages?edit=${r.slug}`);
  }
  return (
    <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-1.5"><Label htmlFor="cp-url">Client&apos;s website</Label><Input id="cp-url" name="url" required placeholder="https://" /></div>
      <div className="space-y-1.5"><Label htmlFor="cp-email">Where should leads go?</Label><Input id="cp-email" name="leadEmail" type="email" required placeholder="Client's email" /></div>
      <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="cp-note">What should the page sell? (optional)</Label><Textarea id="cp-note" name="note" rows={3} placeholder="Their best offer, and who it's for" /></div>
      <Button type="submit" disabled={busy} className="sm:col-span-2 sm:w-fit">{busy ? "Reading their website, up to 2 minutes" : "Make the page"}</Button>
    </form>
  );
}

const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);
const pair = (s: string): [string, string] => { const i = s.indexOf("|"); return i < 0 ? [s.trim(), ""] : [s.slice(0, i).trim(), s.slice(i + 1).trim()]; };

/** Lists are edited as lines of text; pairs as "one | two". */
function toForm(p: ClientPage) {
  return { ...p, pains: p.pains.join("\n"), includes: p.includes.join("\n"), steps: p.steps.map((s) => `${s.title} | ${s.detail}`).join("\n"), reviews: p.reviews.map((r) => `${r.quote} | ${r.name}`).join("\n"), faqs: p.faqs.map((f) => `${f.q} | ${f.a}`).join("\n") };
}
type Form = ReturnType<typeof toForm>;
function fromForm(f: Form): ClientPage {
  return {
    ...f, pains: lines(f.pains), includes: lines(f.includes),
    steps: lines(f.steps).map(pair).map(([title, detail]) => ({ title, detail })),
    reviews: lines(f.reviews).map(pair).map(([quote, name]) => ({ quote, name })),
    faqs: lines(f.faqs).map(pair).map(([q, a]) => ({ q, a })),
  };
}

type Field = { key: keyof Form; label: string; hint?: string; rows?: number };
const GROUPS: { title: string; fields: Field[] }[] = [
  { title: "Top of the page", fields: [{ key: "who", label: "Who it's for" }, { key: "promise", label: "Headline" }, { key: "videoUrl", label: "Video link", hint: "YouTube, Vimeo or .mp4. Their website photo shows until you add one." }, { key: "cta", label: "Button words" }, { key: "intro", label: "Short intro", rows: 3 }] },
  { title: "The rest", fields: [{ key: "painTitle", label: "Problem headline" }, { key: "pains", label: "Problems", hint: "One per line.", rows: 5 }, { key: "steps", label: "How it works", hint: "One per line: step | detail", rows: 4 }, { key: "includes", label: "What they get", hint: "One per line.", rows: 5 }, { key: "reviews", label: "Real reviews", hint: "One per line: their words | their name. Only paste real ones.", rows: 4 }, { key: "faqs", label: "Questions", hint: "One per line: question | answer", rows: 6 }] },
  { title: "Brand and leads", fields: [{ key: "name", label: "Business name" }, { key: "color", label: "Main colour" }, { key: "logoUrl", label: "Logo link" }, { key: "imageUrl", label: "Photo link" }, { key: "phone", label: "Phone" }, { key: "leadEmail", label: "Send leads to" }, { key: "pixelId", label: "Their Meta pixel ID", hint: "Counts visits and leads for their ads." }, { key: "privacyUrl", label: "Their privacy page link" }] },
];

export function EditPage({ initial, live }: { initial: ClientPage; live: boolean }) {
  const router = useRouter();
  const [f, setF] = useState(() => toForm(initial));
  const [approved, setApproved] = useState(false);
  const [busy, setBusy] = useState(false);
  async function run(body: object, done: string, after?: () => void) {
    setBusy(true);
    const r = await send(body);
    setBusy(false);
    if (r.ok) { toast.success(done); after?.(); router.refresh(); }
  }
  const page = fromForm(f);
  const url = `/lp/${initial.slug}`;
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        <Link className="underline underline-offset-4" href="/admin/ads/client-pages">All pages</Link>
        {live && <> &middot; Live at <a className="underline underline-offset-4" href={url} target="_blank" rel="noreferrer">komendly.com{url}</a></>}
      </p>
      {GROUPS.map((g) => (
        <Card key={g.title}>
          <CardHeader><CardTitle>{g.title}</CardTitle></CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            {g.fields.map(({ key, label, hint, rows }) => (
              <div key={key} className={rows ? "space-y-1.5 sm:col-span-2" : "space-y-1.5"}>
                <Label htmlFor={`cp-${key}`}>{label}</Label>
                {rows ? <Textarea id={`cp-${key}`} rows={rows} value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} /> : <Input id={`cp-${key}`} value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} />}
                {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
              </div>
            ))}
          </CardContent>
        </Card>
      ))}
      <Card>
        <CardHeader><CardTitle>Video script for the client</CardTitle></CardHeader>
        <CardContent><Label htmlFor="cp-script" className="sr-only">Video script</Label><Textarea id="cp-script" rows={14} value={f.videoScript} onChange={(e) => setF({ ...f, videoScript: e.target.value })} /></CardContent>
      </Card>
      <Card>
        <CardContent className="flex flex-wrap items-center gap-4 pt-6">
          <Button variant="outline" disabled={busy} onClick={() => run({ action: "save", page }, "Saved. The preview is up to date.", () => window.open(`${url}?preview=1`, "_blank", "noopener"))}>Save and preview</Button>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={approved} onChange={(e) => setApproved(e.target.checked)} /> The client approved these words</label>
          <Button disabled={busy || !approved} onClick={() => run({ action: "publish", page, approved }, "The page is live.")}>{live ? "Publish changes" : "Make it live"}</Button>
          {live && <Button variant="outline" disabled={busy} onClick={() => run({ action: "take_down", slug: initial.slug }, "The page is down.")}>Take it down</Button>}
        </CardContent>
      </Card>
    </div>
  );
}
