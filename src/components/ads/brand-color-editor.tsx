"use client";

import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isHex } from "@/lib/ads/brand-form";
import { COLOR_ROLES, colorRoleLabel } from "./brand-copy";

type Color = { hex: string; role: string };

const NEW_COLOR: Color = { hex: "#888888", role: "accent" };
const selectClass =
  "h-11 w-full min-w-0 rounded-lg border border-input bg-transparent px-3 text-base shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 md:text-sm dark:bg-black/20";

/**
 * Colour chips. Everything you tap is 44px: the swatch (it opens the phone's own colour picker), the code, what the colour is used
 * for, and the bin. The saved ids (primary, bg...) stay as they are; the words next to them are plain.
 */
export function BrandColorEditor({ colors, onChange }: { colors: Color[]; onChange: (next: Color[]) => void }) {
  const set = (i: number, patch: Partial<Color>) => onChange(colors.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  return (
    <div className="space-y-3">
      {colors.length > 0 && (
        <ul className="grid gap-2 sm:grid-cols-2">
          {colors.map((c, i) => {
            const valid = isHex(c.hex);
            const known = COLOR_ROLES.some((r) => r.id === c.role);
            return (
              <li key={i} className="glass-subtle space-y-2 rounded-xl p-2">
                <div className="flex items-center gap-2">
                  <label className="relative size-11 shrink-0 cursor-pointer overflow-hidden rounded-full border border-border focus-within:ring-[3px] focus-within:ring-ring">
                    {/* brand colour swatch: user data, intentionally inline */}
                    <span className="absolute inset-0" style={{ backgroundColor: valid ? c.hex : "transparent" }} />
                    <input type="color" value={valid && c.hex.length === 7 ? c.hex : "#000000"} onChange={(e) => set(i, { hex: e.target.value.toUpperCase() })} className="absolute inset-0 size-full cursor-pointer opacity-0" aria-label={`Pick ${colorRoleLabel(c.role).toLowerCase()} (colour ${i + 1})`} />
                  </label>
                  <Input value={c.hex} onChange={(e) => set(i, { hex: e.target.value.trim() })} aria-label={`Colour ${i + 1} code`} aria-invalid={!valid} className="h-11 min-w-0 flex-1 font-mono uppercase" maxLength={9} />
                  <Button type="button" variant="ghost" size="icon" className="size-11" onClick={() => onChange(colors.filter((_, j) => j !== i))} aria-label={`Remove colour ${c.hex}`}><Trash2 /></Button>
                </div>
                <select value={c.role} onChange={(e) => set(i, { role: e.target.value })} aria-label={`What colour ${i + 1} is used for`} className={selectClass}>
                  {!known && <option value={c.role}>{colorRoleLabel(c.role)}</option>}
                  {COLOR_ROLES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                </select>
              </li>
            );
          })}
        </ul>
      )}
      {colors.some((c) => !isHex(c.hex)) && <p className="text-sm text-destructive">A colour code looks like #1A2B3C.</p>}
      {colors.length < 12 && (
        <Button type="button" variant="outline" className="h-11 w-full sm:w-auto" onClick={() => onChange([...colors, NEW_COLOR])}><Plus /> Add colour</Button>
      )}
    </div>
  );
}
