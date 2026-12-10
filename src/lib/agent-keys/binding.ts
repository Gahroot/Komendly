// Which workspace is this request's credential bound to? A connected assistant (OAuth grant) or kmd_ API key is tied to one
// workspace at creation; ordinary web sessions aren't bound (null). Used to fail closed instead of "the user's oldest workspace".
import { prisma } from "@/lib/prisma";
import { AdsHttpError } from "@/lib/ads/workspace";
import { currentAgent } from "./context";
import { hashApiKey, parseBearer } from "./keys";

/**
 * The bound workspace id, or null for a cookie session. Throws 403 `workspace_unbound` when a credential is present but its
 * workspace can't be determined. MCP calls carry it in the agent context; direct `Bearer kmd_` calls look the key up.
 */
export async function boundWorkspaceId(): Promise<string | null> {
  const agent = currentAgent();
  if (agent) {
    if (!agent.workspaceId) throw new AdsHttpError(403, "workspace_unbound", "This connection isn't tied to a workspace. Reconnect in Komendly.");
    return agent.workspaceId;
  }
  let authorization: string | null = null;
  try {
    const { headers } = await import("next/headers");
    authorization = (await headers()).get("authorization");
  } catch {
    return null; // not inside a request
  }
  const raw = parseBearer(authorization);
  if (!raw) return null;
  // getCurrentUser prefers a signed-in cookie over a key: then this is a web session.
  const { getCookieUser } = await import("@/lib/auth");
  if (await getCookieUser()) return null;
  const key = await prisma.agentApiKey.findUnique({ where: { keyHash: hashApiKey(raw) }, select: { workspaceId: true, revokedAt: true } });
  if (!key || key.revokedAt) throw new AdsHttpError(403, "workspace_unbound", "This API key isn't valid. Create a new one in Komendly.");
  return key.workspaceId;
}
