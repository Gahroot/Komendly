"use client";

import { useState } from "react";
import Link from "next/link";
import { Loader2, LogOut } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useAdsWorkspace } from "@/hooks/useAdsWorkspace";
import { accountMenuLinks, avatarInitial, planLabel } from "@/lib/ads/home-model";
import { accountPlanLine } from "@/lib/ads/billing-view";
import { SUPPORT_MAILTO } from "@/lib/support";
import type { WorkspaceView } from "@/lib/ads/run-types";
import { CreditsReadout } from "./ads-account-card";

/** Where a customer lands after logging out. */
export const LOGOUT_NEXT = "/ads/login";

/** Top of the menu: who is signed in, their credits and plan. Plain markup (no menu context), so it renders anywhere. */
export function AccountSummary({ email, data }: { email: string | null | undefined; data: WorkspaceView | undefined }) {
  return (
    <>
      <div className="space-y-0.5 px-3 py-2">
        <p className="text-xs text-muted-foreground">Signed in as</p>
        <p className="truncate text-sm font-medium">{email ?? "Your account"}</p>
      </div>
      {data && (
        <div className="mx-1 mb-1 space-y-0.5 rounded-lg bg-muted/40 px-3 py-2" role="group" aria-label="Your credits">
          <CreditsReadout data={data} compact />
          <p className="text-xs text-muted-foreground">{accountPlanLine({ planLabel: planLabel(data.plan, data.isPaid), isPaid: data.isPaid, packUnlocked: data.packUnlocked, editPassUntil: data.editPassUntil })}</p>
        </div>
      )}
    </>
  );
}

/** Account menu for every signed-in /ads/* page: your email, credits and plan, billing, settings, log out. Radix handles keys, Escape and outside taps. */
export function AdsAccountMenu() {
  const { data } = useAdsWorkspace();
  const [leaving, setLeaving] = useState(false);

  async function logout() {
    setLeaving(true);
    // Same call the dashboard uses (src/hooks/useUser.ts); a full page load so no signed-in data is left behind.
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    window.location.href = LOGOUT_NEXT;
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Your account: credits, plans and billing, log out"
          className="ml-1 inline-flex size-11 items-center justify-center rounded-full outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
        >
          <span aria-hidden className="flex size-9 items-center justify-center rounded-full border border-[var(--studio-gold,#f5c542)]/40 bg-[var(--studio-gold,#f5c542)]/15 text-sm font-semibold text-[var(--studio-gold,#f5c542)]">
            {avatarInitial(data?.email)}
          </span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={6} className="w-[min(18rem,calc(100vw-1.5rem))]">
        <AccountSummary email={data?.email} data={data} />
        <DropdownMenuSeparator />
        {accountMenuLinks(data?.plan).map((l) => (
          <DropdownMenuItem key={l.href} asChild className="min-h-11 px-3 text-sm">
            <Link href={l.href}>{l.label}</Link>
          </DropdownMenuItem>
        ))}
        <DropdownMenuItem asChild className="min-h-11 px-3 text-sm">
          <a href={SUPPORT_MAILTO}>Questions? Write to us</a>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={leaving} onSelect={(e) => { e.preventDefault(); void logout(); }} className="min-h-11 px-3 text-sm">
          {leaving ? <Loader2 className="animate-spin" aria-hidden /> : <LogOut aria-hidden />}
          Log out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
