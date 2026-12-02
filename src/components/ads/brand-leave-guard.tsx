"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export interface ClickInfo {
  href: string;
  target?: string | null;
  download?: boolean;
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
}

/**
 * Where a click would take the person away from this page inside the app, or null when it should go through (a new tab, a download,
 * a link on this same page, another website). Pure, so it can be tested without a browser.
 */
export function leavingPath(c: ClickInfo, here: { origin: string; pathname: string; search: string }): string | null {
  if (c.defaultPrevented || c.button !== 0 || c.metaKey || c.ctrlKey || c.shiftKey || c.altKey) return null;
  if (c.download || (c.target && c.target !== "_self")) return null;
  let url: URL;
  try {
    url = new URL(c.href, here.origin);
  } catch {
    return null;
  }
  if (url.origin !== here.origin) return null;
  if (url.pathname === here.pathname && url.search === here.search) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

/** While there are unsaved changes: the browser asks before closing or reloading, and a tap on a link in the app asks first. */
export function BrandLeaveGuard({ dirty }: { dirty: boolean }) {
  const [pending, setPending] = useState<HTMLAnchorElement | null>(null);
  // Set while we replay the tap the person already confirmed, so the guard lets that one through.
  const letThrough = useRef(false);
  const dirtyRef = useRef(dirty);
  useEffect(() => { dirtyRef.current = dirty; }, [dirty]);

  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    const onClick = (e: MouseEvent) => {
      if (!dirtyRef.current || letThrough.current) return;
      const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
      if (!a) return;
      const to = leavingPath(
        { href: a.getAttribute("href") ?? "", target: a.getAttribute("target"), download: a.hasAttribute("download"), button: e.button, metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, defaultPrevented: e.defaultPrevented },
        window.location,
      );
      if (!to) return;
      e.preventDefault();
      e.stopPropagation();
      setPending(a as HTMLAnchorElement);
    };
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [dirty]);

  /** Replays the tap on the same link, so the link does exactly what it always does (and anything it saves first still runs). */
  function leave() {
    const link = pending;
    setPending(null);
    if (!link) return;
    letThrough.current = true;
    link.click();
    letThrough.current = false;
  }

  return (
    <Dialog open={pending !== null} onOpenChange={(open) => { if (!open) setPending(null); }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Leave without saving?</DialogTitle>
          <DialogDescription>You changed something here and haven&apos;t saved it yet.</DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:flex-col-reverse sm:space-x-0">
          <Button type="button" variant="ghost" className="h-11" onClick={() => leave()}>Leave without saving</Button>
          <Button type="button" className="h-11" onClick={() => setPending(null)}>Keep editing</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
