"use client";

import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FONT_ROLES, fontRoleLabel } from "./brand-copy";

type Font = { family: string; role: string; sourceUrl?: string };

const selectClass =
  "h-11 w-full min-w-0 rounded-lg border border-input bg-transparent px-3 text-base shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:w-36 md:text-sm dark:bg-black/20";

export function BrandFontEditor({ fonts, onChange }: { fonts: Font[]; onChange: (next: Font[]) => void }) {
  const set = (i: number, patch: Partial<Font>) => onChange(fonts.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  return (
    <div className="space-y-3">
      {fonts.length === 0 && <p className="text-sm text-muted-foreground">No fonts found on your site.</p>}
      {fonts.map((f, i) => {
        const known = FONT_ROLES.some((r) => r.id === f.role);
        return (
          <div key={i} className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <Input value={f.family} onChange={(e) => set(i, { family: e.target.value })} aria-label={`Font ${i + 1} name`} placeholder="Font name, like Inter" className="h-11 min-w-0 flex-1" maxLength={80} />
              <Button type="button" variant="ghost" size="icon" className="size-11 sm:hidden" onClick={() => onChange(fonts.filter((_, j) => j !== i))} aria-label={`Remove font ${f.family}`}><Trash2 /></Button>
            </div>
            <select value={f.role} onChange={(e) => set(i, { role: e.target.value })} aria-label={`What font ${i + 1} is used for`} className={selectClass}>
              {!known && <option value={f.role}>{fontRoleLabel(f.role)}</option>}
              {FONT_ROLES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
            </select>
            <Button type="button" variant="ghost" size="icon" className="hidden size-11 sm:inline-flex" onClick={() => onChange(fonts.filter((_, j) => j !== i))} aria-label={`Remove font ${f.family}`}><Trash2 /></Button>
          </div>
        );
      })}
      {fonts.length < 6 && (
        <Button type="button" variant="outline" className="h-11 w-full sm:w-auto" onClick={() => onChange([...fonts, { family: "", role: "body" }])}><Plus /> Add font</Button>
      )}
    </div>
  );
}
