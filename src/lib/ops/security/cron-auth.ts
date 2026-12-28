// Shared timing-safe Bearer CRON_SECRET check for Vercel Cron routes.
import { timingSafeEqual } from "node:crypto";

/** Returns true iff CRON_SECRET is set and the request's Authorization header matches `Bearer <secret>` in constant time. */
export function isAuthorizedCron(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  const got = request.headers.get("authorization");
  if (!secret || !got) return false;
  const gotBuf = Buffer.from(got);
  const expBuf = Buffer.from(`Bearer ${secret}`);
  return gotBuf.length === expBuf.length && timingSafeEqual(gotBuf, expBuf);
}
