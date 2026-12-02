// Server-only: route assert for the trial download gate (imports workspace -> auth, so never import from client code).
import { isPaidWorkspace } from "./billing-gates";
import { downloadNeedsVerifiedEmail } from "./download-gate";
import { AdsHttpError } from "./workspace";

/** One call site for the download routes. Email confirmation never blocks a download, so this does not throw today. */
export function assertCanDownload(
  user: { emailVerifiedAt: Date | null },
  workspace: Parameters<typeof isPaidWorkspace>[0],
  run: { isTrial: boolean },
): void {
  if (downloadNeedsVerifiedEmail({ isTrial: run.isTrial, isPaid: isPaidWorkspace(workspace), emailVerified: Boolean(user.emailVerifiedAt) })) {
    throw new AdsHttpError(403, "download_blocked", "This pack can't be downloaded right now.");
  }
}
