"use client";
// Connect, check or switch the Google Ads account without leaving the chat. Same steps as the ad pack's Google window.
import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AccountPickerStep } from "@/components/ads/google-steps/account-picker";
import { ConnectStep, type SetupNote } from "@/components/ads/google-steps/connect";
import { ErrorNote, type NextAction } from "@/components/ads/google-steps/error-note";
import { HELP_PATH, RECHECK_MS, adAccounts, connectErrorText, formatCustomerId, readReturnParams } from "@/components/ads/google-steps/logic";
import { ReadinessStep } from "@/components/ads/google-steps/readiness";
import { useGoogleStatus } from "@/components/ads/google-steps/use-google-status";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { GoogleApiError, googleApi, type GoogleAccount, type GoogleConnection } from "@/lib/ads/google/client-api";

const OPEN_EVENT = "ozzy:google-connect";
/** Open the window from any card or panel in the chat. */
export const openGoogleConnect = () => window.dispatchEvent(new Event(OPEN_EVENT));

export type ConnectView = "connect" | "account" | "ready";
/** Which screen to show: `want` is what the owner asked for, and only counts when it makes sense for this connection. */
export function connectView(conn: Pick<GoogleConnection, "mode" | "customerId"> | null, want: ConnectView | null): ConnectView {
  if (!conn) return "connect";
  if (want === "connect") return "connect";
  if (conn.mode === "oauth" && (!conn.customerId || want === "account")) return "account";
  return "ready";
}

const msg = (e: unknown, fallback: string) => (e instanceof GoogleApiError ? e.message : fallback);
const accountLabel = (c: GoogleConnection) => [c.accountName, c.customerId && formatCustomerId(c.customerId)].filter(Boolean).join(", ") || "your current account";

/** Mounted once per chat. `onReady` runs when the owner is done and the account can run ads; `onLeave` before the trip to Google. */
export function GoogleConnectHost({ onReady, onLeave }: { onReady: () => void; onLeave: () => void }) {
  const [open, setOpen] = useState(false);
  const [returnError, setReturnError] = useState<string | null>(null);
  useEffect(() => {
    const show = () => { setReturnError(null); setOpen(true); };
    window.addEventListener(OPEN_EVENT, show);
    // Back from Google sign-in (?google=connected|error&reason=...).
    const r = readReturnParams(window.location.href);
    if (r.result) {
      window.history.replaceState(window.history.state, "", r.cleaned);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the return address is only readable in the browser
      setReturnError(r.result === "error" ? connectErrorText(r.reason) : null);
      setOpen(true);
    }
    return () => window.removeEventListener(OPEN_EVENT, show);
  }, []);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl" data-testid="google-connect">
        <DialogHeader className="pr-8 text-left">
          <DialogTitle>Google Ads</DialogTitle>
          <DialogDescription>Choose the Google Ads account Ozzy makes campaigns in. Nothing runs or spends until you approve it.</DialogDescription>
        </DialogHeader>
        <ConnectBody initialError={returnError} onLeave={onLeave} onDone={() => { setOpen(false); onReady(); }} />
      </DialogContent>
    </Dialog>
  );
}

function ConnectBody({ initialError, onDone, onLeave }: { initialError: string | null; onDone: () => void; onLeave: () => void }) {
  const { status, hidden, error: loadError, refresh } = useGoogleStatus("");
  const [want, setWant] = useState<ConnectView | null>(null);
  const [note, setNote] = useState<SetupNote | null>(null);
  const [error, setError] = useState<{ message: string; action?: NextAction } | null>(initialError ? { message: initialError } : null);
  const [accounts, setAccounts] = useState<GoogleAccount[] | null>(null);
  const [accountsError, setAccountsError] = useState<string | null>(null);
  const [selecting, setSelecting] = useState<string | null>(null);
  const [busy, setBusy] = useState<"check" | "resend" | null>(null);

  const conn = status?.connection ?? null;
  const view = connectView(conn, want);
  const list = useMemo(() => (accounts ? adAccounts(accounts) : null), [accounts]);
  const ready = view === "ready" && !!conn?.readiness.canPublish;

  useEffect(() => { void refresh(); }, [refresh]);

  const go = (v: ConnectView | null) => { setError(null); setWant(v); };
  const signIn = async () => {
    const { url } = await googleApi.connect(`${window.location.pathname}${window.location.search}`);
    onLeave();
    window.location.assign(url);
  };
  const create = async (input: { email: string; currency: string; timeZone: string }) => {
    const r = await googleApi.createAccount(input);
    setNote({ kind: "created", email: input.email, billingUrl: r.billingUrl, customerId: r.customerId });
    await refresh();
    go(null);
  };
  const link = async (customerId: string) => {
    const r = await googleApi.managerLink(customerId);
    setNote({ kind: "linked", customerId, acceptUrl: r.acceptUrl });
    await refresh();
    go(null);
  };
  const loadAccounts = useCallback(async () => {
    setAccountsError(null); setAccounts(null);
    try { setAccounts((await googleApi.accounts()).accounts); } catch (e) { setAccountsError(msg(e, "We couldn't load your Google Ads accounts.")); }
  }, []);
  useEffect(() => {
    if (view === "account" && !accounts && !accountsError) void loadAccounts();
  }, [view, accounts, accountsError, loadAccounts]);
  const select = useCallback(async (a: GoogleAccount) => {
    setSelecting(a.customerId); setError(null);
    try { await googleApi.select(a.customerId, a.loginCustomerId); await refresh(); setWant(null); }
    catch (e) { setError({ message: msg(e, "We couldn't pick that account. Please choose it again.") }); }
    finally { setSelecting(null); }
  }, [refresh]);

  // Accepting the request or adding a card happens in Google Ads: look again while this window is visible.
  const waiting = view === "ready" && !ready;
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, RECHECK_MS);
    return () => clearInterval(t);
  }, [waiting, refresh]);

  if (hidden) return <p className="text-sm text-muted-foreground">Google Ads isn&apos;t switched on for your account yet.</p>;
  if (!status) {
    return loadError ? <ErrorNote message={loadError} action={{ label: "Try again", onClick: () => void refresh() }} /> : (
      <div className="space-y-3" aria-busy="true" aria-label="Loading"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-14 w-full" /><Skeleton className="h-14 w-full" /></div>
    );
  }
  if (!status.available) {
    return (
      <div className="space-y-3 text-sm text-muted-foreground">
        <p>Running ads on Google is part of the paid plans.</p>
        <Button asChild><Link href="/ads/billing">See plans</Link></Button>
      </div>
    );
  }

  return (
    <div className="space-y-4" aria-live="polite">
      {conn?.customerId && view !== "ready" && (
        <div className="space-y-2 rounded-md border border-border bg-muted/50 px-3 py-3 text-sm" data-testid="google-switching">
          <p>Ozzy uses <span className="font-medium">{accountLabel(conn)}</span> now. {view === "account" ? "Picking another account" : "Signing in or sending a new access request"} replaces it.</p>
          <p className="text-muted-foreground">Campaigns stay in the old account, but Ozzy can&apos;t start or pause them after you switch. Pause any you don&apos;t want running first.</p>
          <Button size="sm" variant="outline" onClick={() => go(null)}>Keep this account</Button>
        </div>
      )}
      {view === "connect" ? (
        <ConnectStep note={null} onSignIn={signIn} onCreate={create} onLink={link} canCreate={status.canCreateAccounts === true} oauthVerified={status.oauthVerified === true} />
      ) : view === "account" ? (
        <>
          <AccountPickerStep accounts={list} error={accountsError} selectedId={conn?.customerId ?? null} selecting={selecting} onSelect={(a) => void select(a)} onRetry={() => void loadAccounts()} onCreateInstead={() => go("connect")} />
          {!!list?.length && <Button variant="ghost" size="sm" onClick={() => go("connect")}>Connect another way</Button>}
        </>
      ) : conn && (
        <ReadinessStep connection={conn} note={note} checking={busy === "check"} resending={busy === "resend"}
          onRecheck={() => { setBusy("check"); void refresh().finally(() => setBusy(null)); }}
          onResendLink={() => {
            if (!conn.customerId) return;
            setBusy("resend"); setError(null);
            link(conn.customerId).catch((e) => setError({ message: msg(e, "We couldn't send the access request."), action: { label: "Get help", href: HELP_PATH } })).finally(() => setBusy(null));
          }} />
      )}
      {error && <ErrorNote message={error.message} action={error.action} />}
      {view === "ready" && conn && (
        <DialogFooter className="gap-2 sm:justify-between">
          <Button variant="outline" onClick={() => { setAccounts(null); setAccountsError(null); go(conn.mode === "oauth" ? "account" : "connect"); }}>Use a different account</Button>
          <Button onClick={onDone} disabled={!ready}>{!ready && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />}{ready ? "Continue with Ozzy" : "Waiting for Google"}</Button>
        </DialogFooter>
      )}
    </div>
  );
}
