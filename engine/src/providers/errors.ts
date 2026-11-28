/** Provider is not usable right now (no login, expired, usage limit). Jobs should wait, not burn retries. */
export class ProviderUnavailableError extends Error {
  constructor(
    message: string,
    readonly retryAfterMs = 5 * 60_000,
  ) {
    super(message);
    this.name = "ProviderUnavailableError";
  }
}

/** HTTP statuses worth retrying: timeouts, conflicts, throttling, and server/gateway errors (Cloudflare 52x, Anthropic-style 529). */
const RETRY_STATUS = new Set([408, 409, 425, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524, 529]);
const RETRY_CODE = /^(ECONNRESET|ECONNREFUSED|ECONNABORTED|ETIMEDOUT|EPIPE|EAI_AGAIN|ENOTFOUND|ENETUNREACH|EHOSTUNREACH|UND_ERR\w*)$/;
const RETRY_NAME = /^(TimeoutError|ResponseStalledError|ThrottlingException|TooManyRequestsException|SlowDown|InternalError|ServiceUnavailable|RequestTimeout|RequestTimeoutException|ServiceUnavailableException)$/;
const RETRY_MSG = /fetch failed|socket hang up|other side closed|network ?error|ECONNRESET|ETIMEDOUT|EAI_AGAIN|timed? ?out|rate.?limit|too many requests|overloaded|bad gateway|service unavailable|gateway time-?out|internal server error|server error|try again later|stream ended (before|without)/i;
/** Status in a message like "Codex Image API (502)" or "OpenAI /responses (503): ...". */
const STATUS_IN_MSG = /\((\d{3})\)/;

/**
 * Why an error looks transient (worth retrying later with backoff), or null when it doesn't.
 * Looks at the error and up to 3 levels of `cause`: HTTP status (ProviderError.statusCode, AWS $metadata), Node/undici
 * codes, AWS error names and well-known messages. Never true for an AbortError: whoever aborted decides what happens.
 * ProviderUnavailableError is handled separately by the runner (wait without spending an attempt).
 */
export function transientReason(e: unknown): string | null {
  let cur: unknown = e;
  for (let depth = 0; depth < 4 && cur; depth++) {
    if (cur instanceof ProviderUnavailableError) return null;
    if (typeof cur !== "object") return RETRY_MSG.test(String(cur)) ? String(cur).slice(0, 120) : null;
    const o = cur as { name?: unknown; code?: unknown; message?: unknown; statusCode?: unknown; status?: unknown; $metadata?: { httpStatusCode?: unknown }; $retryable?: unknown; cause?: unknown };
    const name = typeof o.name === "string" ? o.name : "";
    if (name === "AbortError") return null;
    const msg = typeof o.message === "string" ? o.message : "";
    const status = [o.statusCode, o.status, o.$metadata?.httpStatusCode, Number(STATUS_IN_MSG.exec(msg)?.[1])].find((s): s is number => typeof s === "number" && s >= 100);
    if (status !== undefined && RETRY_STATUS.has(status)) return `http ${status}`;
    if (status !== undefined && status >= 400 && status < 500) return null; // bad request, auth, not found, moderation: retrying won't help
    if (o.$retryable) return `retryable ${name || "aws error"}`;
    if (typeof o.code === "string" && RETRY_CODE.test(o.code)) return o.code;
    if (RETRY_NAME.test(name)) return name;
    if (RETRY_MSG.test(msg)) return msg.slice(0, 120);
    cur = o.cause;
  }
  return null;
}
