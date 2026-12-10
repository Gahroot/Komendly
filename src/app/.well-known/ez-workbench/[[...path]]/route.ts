/**
 * EZ Workbench route for the Next.js App Router (written by `ezcoder-workbench adopt` to
 * app/.well-known/ez-workbench/[[...path]]/route.ts). Actions resolve the session with the app's
 * own helpers (e.g. `auth()` or `cookies()`), which work inside this route handler.
 *
 * Exclude `/.well-known/ez-workbench` from auth middleware/proxy matchers (middleware.ts or proxy.ts,
 * e.g. NextAuth's `authorized` callback): otherwise signed-out Workbench requests are redirected to
 * the login page before they reach this route. Workbench requests carry their own HMAC proof.
 * Wrap server actions with `runServerAction` from ./next so their `redirect()` counts as success.
 */
import { workbench } from "../../../../lib/ez-workbench/actions";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const handle = (request: Request): Promise<Response> => workbench.fetch(request);

export { handle as GET, handle as HEAD, handle as POST };
