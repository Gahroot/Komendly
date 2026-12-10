// One fetch helper for the Running ads screens: JSON in and out, plain-words errors, never throws.
export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: string; code?: string };

export async function api<T>(url: string, init?: RequestInit): Promise<ApiResult<T>> {
  try {
    const res = await fetch(url, { ...init, cache: "no-store", headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
    const body = (await res.json().catch(() => ({}))) as T & { error?: string; code?: string };
    if (!res.ok) return { ok: false, error: body.error ?? "Something went wrong. Please try again.", code: body.code };
    return { ok: true, data: body };
  } catch {
    return { ok: false, error: "We couldn't reach Komendly. Check your connection and try again." };
  }
}
