// Shared helpers for remembering where /api/ads/meta/connect came from (popup vs redirect fallback, safe same-site path)
// and rendering friendly dark-themed HTML errors instead of raw JSON when opened in a browser popup/tab.
import type { NextResponse } from "next/server";
import { ADS_HOME, adsAuthHref, adsSafeNext } from "@/lib/ads/auth-flow";

export const META_CONNECT_COOKIE = "kmd_meta_connect";
export type MetaConnectFlow = "popup" | "redirect";

export interface MetaConnectReturn {
  next: string;
  flow: MetaConnectFlow;
}

const COOKIE_MAX_AGE_S = 600;

export function escMetaHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Public request origin (honours reverse-proxy headers on Railway, falls back to request.url). */
export function metaRequestOrigin(request: Request): string {
  const url = new URL(request.url);
  const fwdHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  if (!fwdHost) return url.origin;
  const fwdProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || url.protocol.replace(":", "") || "https";
  return `${fwdProto}://${fwdHost}`;
}

/** Resolves safe same-site return destination from ?next= or same-origin Referer, falling back to /ads/app. */
export function resolveMetaConnectTarget(request: Request): MetaConnectReturn {
  const url = new URL(request.url);
  const rawNext = url.searchParams.get("next");
  let candidate = rawNext;
  if (!candidate) {
    const referer = request.headers.get("referer");
    if (referer) {
      try {
        const ref = new URL(referer);
        if (ref.origin === url.origin || ref.origin === metaRequestOrigin(request)) {
          candidate = `${ref.pathname}${ref.search}`;
        }
      } catch {
        // Ignore invalid Referer header.
      }
    }
  }
  const flow: MetaConnectFlow = url.searchParams.get("flow") === "redirect" ? "redirect" : "popup";
  return { next: adsSafeNext(candidate, ADS_HOME), flow };
}

export function setMetaConnectCookie(response: NextResponse, target: MetaConnectReturn, request: Request): void {
  const secure = metaRequestOrigin(request).startsWith("https:");
  response.cookies.set(META_CONNECT_COOKIE, JSON.stringify(target), {
    httpOnly: true,
    sameSite: "lax",
    path: "/api/ads/meta",
    maxAge: COOKIE_MAX_AGE_S,
    secure,
  });
}

function parseCookieHeader(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return null;
}

export function readMetaConnectCookie(request: Request): MetaConnectReturn {
  const raw = parseCookieHeader(request.headers.get("cookie"), META_CONNECT_COOKIE);
  if (!raw) return { next: ADS_HOME, flow: "popup" };
  try {
    const parsed = JSON.parse(raw) as { next?: unknown; flow?: unknown };
    return {
      next: adsSafeNext(typeof parsed.next === "string" ? parsed.next : null, ADS_HOME),
      flow: parsed.flow === "redirect" ? "redirect" : "popup",
    };
  } catch {
    return { next: ADS_HOME, flow: "popup" };
  }
}

export function clearMetaConnectCookie(response: NextResponse, request: Request): void {
  const secure = metaRequestOrigin(request).startsWith("https:");
  response.cookies.set(META_CONNECT_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/api/ads/meta",
    maxAge: 0,
    secure,
  });
}

export function metaConnectErrorHtml(params: { status: number; message: string; returnTo: string }): string {
  const href = params.status === 401 ? adsAuthHref("login", { next: params.returnTo }) : adsSafeNext(params.returnTo, ADS_HOME);
  const label = params.status === 401 ? "Sign in to Komendly" : "Back to Komendly";
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"><title>Meta · Komendly</title>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:ui-sans-serif,system-ui,sans-serif;color:#fff1d6;background:linear-gradient(180deg,#0b0720 0%,#1f1040 70%,#3a1428 100%)">
<main style="max-width:380px;margin:24px;text-align:center">
<img src="/brand/ozzy-classic-confused.png" width="112" height="112" alt="" style="image-rendering:pixelated;display:block;margin:0 auto -14px;position:relative">
<div style="background:rgba(40,22,80,.72);border:1px solid rgba(255,225,170,.14);border-radius:24px;padding:32px 24px 26px">
<p style="font-family:Georgia,serif;font-size:22px;line-height:1.3;margin:0 0 18px">${escMetaHtml(params.message)}</p>
<a href="${escMetaHtml(href)}" style="display:inline-block;background:#ffcf4a;color:#2a0f10;font-weight:600;text-decoration:none;padding:12px 22px;border-radius:14px;box-shadow:inset 0 -2px 0 #c98a1a">${escMetaHtml(label)}</a>
</div></main></body></html>`;
}
