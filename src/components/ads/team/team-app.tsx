"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { TeamStatus } from "@/lib/ads/team/rules";
import type { OzzyWatchView } from "@/lib/ads/team/watch";
import { TeamSetup } from "./team-setup";
import { TeamDashboard } from "./team-dashboard";

export async function teamFetch<T = unknown>(url: string, init?: RequestInit): Promise<{ ok: true; data: T } | { ok: false; error: string; data: Record<string, unknown> }> {
  try {
    // Keep the desk's membership selection on every read/write, including nested panels.
    if (/^\/api\/ads\/growth(?:[/?]|$)/.test(url) && window.location.pathname === "/ads/growth") {
      const selected = new URLSearchParams(window.location.search).getAll("workspace");
      if (selected.length) {
        const target = new URL(url, window.location.origin);
        for (const id of selected) target.searchParams.append("workspace", id);
        url = target.pathname + target.search;
      }
    }
    const res = await fetch(url, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
    const data = await res.json().catch(() => ({}));
    if (res.ok) return { ok: true, data: data as T };
    return { ok: false, error: (data as { error?: string }).error ?? "Something went wrong. Please try again.", data };
  } catch {
    return { ok: false, error: "Couldn't reach Komendly. Check your connection and try again.", data: {} };
  }
}

export function metaConnectUrl(next = "/ads/team", flow: "popup" | "redirect" = "popup"): string {
  const q = new URLSearchParams({ next });
  if (flow === "redirect") q.set("flow", "redirect");
  return `/api/ads/meta/connect?${q.toString()}`;
}

export function shouldRefreshTeamOnFocus(status: { meta: { connected: boolean }; mandate: { state?: string } | null } | null): boolean {
  if (!status) return false;
  return !status.meta.connected || status.mandate?.state === "needs_reconnect";
}

/** Opens the Meta connect popup (falls back to same-tab navigation if a browser blocks popups); the callback posts "komendly:meta" back. */
export function openMetaConnect(next = "/ads/team") {
  const w = window.open(metaConnectUrl(next, "popup"), "komendly-meta", "width=600,height=760");
  if (!w || w.closed) window.location.assign(metaConnectUrl(next, "redirect"));
}

export function TeamApp({ initial, watch = null }: { initial: TeamStatus; watch?: OzzyWatchView | null }) {
  const [status, setStatus] = useState(initial);
  const [loading, setLoading] = useState(false);
  const lastFocusRefresh = useRef(0);
  const refresh = useCallback(async () => {
    setLoading(true);
    const r = await teamFetch<TeamStatus>("/api/ads/team", { cache: "no-store" });
    if (r.ok) setStatus(r.data);
    setLoading(false);
  }, []);
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.origin === window.location.origin && (e.data as { type?: string })?.type === "komendly:meta") void refresh();
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [refresh]);
  const waitMeta = shouldRefreshTeamOnFocus(status);
  useEffect(() => {
    if (!waitMeta) return;
    const maybeRefresh = () => {
      if (document.visibilityState === "hidden") return;
      const now = Date.now();
      if (now - lastFocusRefresh.current < 1500) return;
      lastFocusRefresh.current = now;
      void refresh();
    };
    window.addEventListener("focus", maybeRefresh);
    document.addEventListener("visibilitychange", maybeRefresh);
    return () => {
      window.removeEventListener("focus", maybeRefresh);
      document.removeEventListener("visibilitychange", maybeRefresh);
    };
  }, [waitMeta, refresh]);
  // While the team is setting up or changing state, check back every 30s so new steps appear without a reload.
  const m = status.mandate;
  const off = m && (m.state === "paused" || m.state === "stopped");
  const settling = !!m && (m.state === "pending" || (m.status === "active" ? off : !off));
  useEffect(() => {
    if (!settling) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (cancelled) return;
      timer = setTimeout(async () => {
        if (cancelled) return;
        if (document.visibilityState === "visible") await refresh();
        schedule();
      }, 30_000);
    };
    schedule();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [settling, refresh]);

  return status.mandate
    ? <TeamDashboard status={status} refresh={refresh} loading={loading} watch={watch} />
    : <TeamSetup status={status} refresh={refresh} loading={loading} />;
}
