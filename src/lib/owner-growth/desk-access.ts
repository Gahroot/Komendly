import { AdsHttpError } from '@/lib/ads/workspace';
import { requireTeamAccess } from '@/lib/ads/team/server';

// A desk link applies to this tab only. Never silently fall back to the primary
// business for a malformed, unauthorized, stale, or credential-bound request.
export async function requireDeskAccess(request: Request, opts: { human?: boolean } = {}) {
  const ids = new URL(request.url).searchParams.getAll('workspace');
  if (ids.length > 1) throw new AdsHttpError(400, 'invalid_workspace', 'Use a single workspace link.');
  return requireTeamAccess({ ...opts, deskWorkspace: ids[0] });
}
