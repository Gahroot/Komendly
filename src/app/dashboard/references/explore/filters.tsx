import Link from "next/link";
import type { ExploreResult } from "@/lib/reference-library/explore";

const TECHNIQUES: Array<[string, string]> = [["picture", "Picture and cuts"], ["motion_graphics", "Motion graphics"], ["structure", "Story and structure"], ["sound_design", "Sound design"]];
const CLASSES: Record<string, string> = { paid_ad: "Paid ads", organic_edit: "Organic edits" };
const FORMATS: Record<string, string> = { product_launch: "Product launch", motion_design: "Motion design", talking_head: "Talking head", explainer: "Explainer", product_demo: "Product demo", teaser: "Teaser", tiktok: "TikTok", reel: "Reel", short: "Short", long_form: "Long form", other: "Other" };

/** Filter chips as links: each toggles one filter and keeps the question. */
export function Filters({ facets, params, question }: { facets: ExploreResult["facets"]; params: Record<string, string>; question: string }) {
  const href = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value == null || next.get(key) === value) next.delete(key); else next.set(key, value);
    if (question) next.set("q", question);
    return `/dashboard/references/explore${next.size ? `?${next}` : ""}`;
  };
  const groups: Array<{ key: string; label: string; options: Array<{ value: string; label: string; count?: number }> }> = [
    { key: "category", label: "Technique", options: TECHNIQUES.map(([value, label]) => ({ value, label })) },
    { key: "contentClass", label: "Content", options: facets.contentClass.map((c) => ({ value: c.value, label: CLASSES[c.value] ?? c.value, count: c.count })) },
    { key: "format", label: "Format", options: facets.format.filter((f) => f.count > 0).map((f) => ({ value: f.value, label: FORMATS[f.value] ?? f.value, count: f.count })) },
    { key: "niche", label: "Niche", options: facets.niche.slice(0, 8).map((n) => ({ value: n.value, label: n.value, count: n.count })) },
  ];
  return (
    <div className="space-y-2" aria-label="Filters">
      {groups.filter((g) => g.options.length > 1 || g.key === "category").map((g) => (
        <div key={g.key} className="flex flex-wrap items-center gap-1.5">
          <span className="w-20 shrink-0 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{g.label}</span>
          {g.options.map((o) => {
            const on = params[g.key] === o.value;
            return (
              <Link key={o.value} href={href(g.key, o.value)} aria-pressed={on} scroll={false}
                className={`rounded-full border px-3 py-1 text-sm transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 ${on ? "border-foreground bg-foreground text-background" : "border-border bg-card text-foreground hover:bg-accent"}`}>
                {o.label}{o.count != null && <span className={on ? "opacity-70" : "text-muted-foreground"}> {o.count}</span>}
              </Link>
            );
          })}
          {params[g.key] && <Link href={href(g.key, null)} scroll={false} className="text-xs text-muted-foreground underline underline-offset-4">clear</Link>}
        </div>
      ))}
    </div>
  );
}
