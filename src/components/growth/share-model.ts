// Pure helpers behind every "Copy" and "Share" button on the gifts, refer and showcase pages (no React, no DOM).
// The browser objects are passed in so the logic can be tested with plain fakes.

export type ClipboardLike = { writeText(text: string): Promise<void> } | undefined;
export type ShareNavigator = { share?: (data: { title?: string; text?: string; url?: string }) => Promise<void> } | undefined;

/** How the Copy button looks: idle shows "Copy link", copied shows "Copied", failed tells the person what to do instead. */
export type CopyUi = "idle" | "copied" | "failed";

export const COPY_LABEL: Record<CopyUi, string> = { idle: "Copy link", copied: "Copied", failed: "Couldn't copy" };
export const COPY_HELP: Record<CopyUi, string> = { idle: "", copied: "Link copied. Paste it into a message.", failed: "Press and hold the link above, then choose Copy." };
/** "Copied" goes back to "Copy link" after this long. */
export const COPIED_RESET_MS = 2000;

/** Writes `text` to the clipboard. false = not possible here (no clipboard, or the browser said no). Never throws. */
export async function copyToClipboard(text: string, clipboard: ClipboardLike = typeof navigator === "undefined" ? undefined : navigator.clipboard): Promise<boolean> {
  if (!clipboard || typeof clipboard.writeText !== "function") return false;
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** The Copy button's next state after a copy attempt. */
export function copyResultUi(ok: boolean): CopyUi {
  return ok ? "copied" : "failed";
}

/** Is the phone's own share sheet available? (Web Share API) */
export function canNativeShare(nav: ShareNavigator = typeof navigator === "undefined" ? undefined : navigator): boolean {
  return !!nav && typeof nav.share === "function";
}

export type NativeShareResult = "shared" | "dismissed" | "unavailable";

/** Opens the share sheet. "dismissed" = the person closed it (not an error). */
export async function nativeShare(data: { title: string; text: string; url: string }, nav: ShareNavigator = typeof navigator === "undefined" ? undefined : navigator): Promise<NativeShareResult> {
  if (!nav || typeof nav.share !== "function") return "unavailable";
  try {
    await nav.share(data);
    return "shared";
  } catch {
    return "dismissed";
  }
}

/** "https://www.komendly.com/r/sam-k3x9" -> "www.komendly.com/r/sam-k3x9" (for reading aloud or showing small). */
export function displayLink(link: string): string {
  return link.replace(/^https?:\/\//, "");
}
