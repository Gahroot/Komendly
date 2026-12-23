"use client";
// Which client is open: shared by every sidebar, plus the guard for tabs left open on another client.
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ACTIVE_WORKSPACE_COOKIE } from "@/lib/ads/client-workspaces";
import type { WorkspaceView } from "@/lib/ads/client-workspaces-server";

const Ctx = createContext<WorkspaceView | null>(null);
export const useWorkspaces = () => useContext(Ctx);
export const activeName = (v: WorkspaceView | null) => v?.options.find((o) => o.id === v.activeId)?.name ?? null;

/** The client this browser has open now: the cookie when it names one of ours, else home. */
export function browserWorkspace(cookie: string, view: Pick<WorkspaceView, "homeId" | "options">): string {
  const id = cookie.split("; ").find((c) => c.startsWith(`${ACTIVE_WORKSPACE_COOKIE}=`))?.slice(ACTIVE_WORKSPACE_COOKIE.length + 1);
  return id && view.options.some((o) => o.id === id) ? id : view.homeId;
}

/** After switching, pages about one chat, pack or brand belong to the old client: go to that section's home. Others just reload. */
export function pathAfterSwitch(pathname: string): string {
  if (pathname.startsWith("/studio")) return "/studio";
  if (/^\/ads\/(runs|start|brands|gifts|coach|agency|billing)(\/|$)/.test(pathname)) return "/ads/app";
  if (/^\/dashboard\/(billing|settings|api|create|videos)/.test(pathname)) return "/dashboard";
  return pathname;
}

export async function openClient(id: string, to: string): Promise<boolean> {
  const res = await fetch("/api/ads/workspaces/active", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) }).catch(() => null);
  if (!res?.ok) return false;
  window.location.assign(to); // a full load: nothing of the old client may stay on screen
  return true;
}

export function WorkspaceProvider({ view, children }: { view: WorkspaceView | null; children: ReactNode }) {
  return (
    <Ctx.Provider value={view}>
      {children}
      {view && view.options.length > 1 ? <OtherTabGuard view={view} /> : null}
    </Ctx.Provider>
  );
}

/** Another tab switched clients: stop here before anything lands in the wrong one. */
function OtherTabGuard({ view }: { view: WorkspaceView }) {
  const [other, setOther] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const check = () => {
      if (document.visibilityState === "hidden") return;
      const now = browserWorkspace(document.cookie, view);
      setOther(now === view.activeId ? null : now);
    };
    check();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => { window.removeEventListener("focus", check); document.removeEventListener("visibilitychange", check); };
  }, [view]);
  const name = (id: string | null) => view.options.find((o) => o.id === id)?.name ?? "";
  const stay = async () => {
    const res = await fetch("/api/ads/workspaces/active", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: view.activeId }) }).catch(() => null);
    if (res?.ok) setOther(null);
    else setFailed(true);
  };
  return (
    <Dialog open={other !== null}>
      <DialogContent showCloseButton={false} className="sm:max-w-md" onEscapeKeyDown={(e) => e.preventDefault()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>You switched to {name(other)}</DialogTitle>
          <DialogDescription>This tab still shows {name(view.activeId)}. Pick one so nothing ends up with the wrong client.</DialogDescription>
        </DialogHeader>
        {failed ? <p role="alert" className="text-sm text-destructive">That didn&apos;t work. Check your connection and try again.</p> : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => void stay()}>Stay in {name(view.activeId)}</Button>
          <Button onClick={() => window.location.assign(pathAfterSwitch(window.location.pathname))}>Go to {name(other)}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
