"use client";
// Prompt Kit PromptSuggestion, on the Studio chip: tap to send it as your next message.
import { ArrowUpRight, BarChart3, Clapperboard, CalendarRange, Wallet, type LucideIcon } from "lucide-react";
import { CAPTAIN_STARTERS } from "./format";

export function CaptainSuggestions({ items, disabled, onSend }: { items: string[]; disabled: boolean; onSend: (text: string) => void }) {
  if (items.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Suggested next messages" data-testid="captain-suggestions">
      {items.map((s) => (
        <button key={s} type="button" disabled={disabled} onClick={() => onSend(s)} className="studio-chip !h-auto min-h-9 max-w-full py-1.5 text-left leading-tight pointer-coarse:min-h-11">
          <span className="min-w-0">{s}</span>
          {/* ui-design: keep arrow-link — matches the existing Studio starter chips and rows (studio-home.tsx), one icon language across the chat */}
          <ArrowUpRight className="size-3.5 shrink-0 text-[var(--studio-gold)]" aria-hidden />
        </button>
      ))}
    </div>
  );
}

const STARTER_ICON: Record<(typeof CAPTAIN_STARTERS)[number]["id"], LucideIcon> = { month: BarChart3, paying: Wallet, more: Clapperboard, plan: CalendarRange };

/** Day-one starts for the ads side of Ozzy. They fill the box (like the video starters); the owner sends. */
export function CaptainStarters({ onPick, variant }: { onPick: (prompt: string) => void; variant: "list" | "chips" }) {
  if (variant === "chips") {
    return (
      <ul className="flex flex-wrap justify-center gap-2" aria-label="Ask Ozzy about your ads (fills the box)">
        {CAPTAIN_STARTERS.map((s) => {
          const Icon = STARTER_ICON[s.id];
          return (
            <li key={s.id} className="max-w-full">
              <button type="button" className="studio-chip !h-auto min-h-11 max-w-full py-2 text-left leading-tight" onClick={() => onPick(s.prompt)}>
                <Icon className="size-4 shrink-0 text-[var(--studio-gold)]" aria-hidden />
                <span className="min-w-0">{s.title}</span>
              </button>
            </li>
          );
        })}
      </ul>
    );
  }
  return (
    <ul className="ozzy-ideas" aria-label="Ask Ozzy about your ads (fills the box)">
      {CAPTAIN_STARTERS.map((s) => {
        const Icon = STARTER_ICON[s.id];
        return (
          <li key={s.id} className="min-w-0">
            <button type="button" className="group flex h-full min-h-12 w-full items-center gap-3 px-3 py-2.5 text-left text-sm hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--studio-gold)] sm:px-4" onClick={() => onPick(s.prompt)}>
              <Icon className="size-4 shrink-0 text-[var(--studio-gold)]" aria-hidden />
              <span className="flex-1">{s.title}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
