import { openWorkspace } from "@/lib/ads/client-workspaces-server";
import { getCurrentUser } from "@/lib/auth";
import { safeAppNext } from "@/lib/hub/safe-next";

// Relative on purpose: behind a proxy request.url can carry another host, and the browser would arrive there signed out.
const go = (path: string) => new Response(null, { status: 307, headers: { Location: path, "Cache-Control": "no-store" } });

/** A link into another client's chat or ads: open that client, then go there. Only ever changes which of your own clients is open. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const next = safeAppNext(url.searchParams.get("next"), "/studio");
  const user = await getCurrentUser();
  if (!user) return go(`/ads/login?next=${encodeURIComponent(next)}`);
  const ok = await openWorkspace(user, url.searchParams.get("id") ?? "").then(() => true, () => false);
  return go(ok ? next : "/studio");
}
