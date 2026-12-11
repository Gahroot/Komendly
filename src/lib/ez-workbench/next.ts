/**
 * EZ Workbench helpers for Next.js (written by `ezcoder-workbench adopt` next to actions.ts).
 * Kept out of the route file because App Router route files may only export route fields.
 *
 *   run: async (input, ctx) => runServerAction(() => createInvoice(undefined, toFormData(input)))
 */
import { WorkbenchError } from "./runtime";

export interface ServerActionOutcome<T> {
  /** What the server action returned (e.g. a useActionState error object). */
  result?: T;
  /** Set when the action called `redirect()`: Next signals success that way. */
  redirectedTo?: string;
  redirectType?: string;
}

/**
 * Runs a server action (or anything calling `redirect()`/`notFound()`/`forbidden()`/`unauthorized()`).
 * Next.js ends a successful mutation with `redirect()`, which throws an error whose `digest` is
 * `NEXT_REDIRECT;<type>;<url>;<status>;`. That is success: this returns `{ redirectedTo }`.
 * `notFound()`, `forbidden()` and `unauthorized()` become the matching Workbench errors.
 */
export async function runServerAction<T>(
  action: () => T | Promise<T>,
): Promise<ServerActionOutcome<T>> {
  try {
    return { result: await action() };
  } catch (error) {
    const digest = (error as { digest?: unknown } | null)?.digest;
    if (typeof digest !== "string") throw error;
    if (digest.startsWith("NEXT_REDIRECT;")) {
      const parts = digest.split(";");
      // The URL itself may contain ";": it is everything between the type and the status.
      const tail = parts.at(-1) === "" ? 2 : 1;
      return {
        redirectedTo: parts.slice(2, parts.length - tail).join(";"),
        ...(parts[1] ? { redirectType: parts[1] } : {}),
      };
    }
    if (digest === "NEXT_NOT_FOUND" || digest.startsWith("NEXT_HTTP_ERROR_FALLBACK;404"))
      throw new WorkbenchError("not_found", "The action called notFound().");
    if (digest.startsWith("NEXT_HTTP_ERROR_FALLBACK;403"))
      throw new WorkbenchError("forbidden", "The action called forbidden().");
    if (digest.startsWith("NEXT_HTTP_ERROR_FALLBACK;401"))
      throw new WorkbenchError("unauthorized", "The action called unauthorized().");
    throw error;
  }
}

/** Server actions bound to forms take FormData: build it from a flat JSON input. */
export function toFormData(input: Record<string, unknown>): FormData {
  const form = new FormData();
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === null) continue;
    for (const item of Array.isArray(value) ? value : [value])
      form.append(key, typeof item === "object" ? JSON.stringify(item) : String(item));
  }
  return form;
}
