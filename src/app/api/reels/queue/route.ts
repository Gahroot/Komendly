// Desktop publisher / motion-agent contract (docs/growth-ecosystem/reels.md). Bearer REELS_AGENT_TOKEN (or CRON_SECRET).
//   GET                      -> due social_queue items (+ 10-min presigned silent/voiced video URL + script)
//   POST {action:"status", id, ok, postUrl?|error?}      -> record the attempt (retry/backoff or pause)
//   POST {action:"voiced-upload", reelId}                -> presigned PUT url for voiced.mp4
//   POST {action:"voiced", reelId}                       -> register the uploaded voiced.mp4 (preferred over silent for publishing)
import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { presignGet } from "@/lib/ads/storage";
import { headObjectSize, presignPut } from "@/lib/studio/storage";
import { prisma } from "@/lib/prisma";
import { REEL_EVENTS, nextQueueState, queueItemDue, type QueueProps, type ReelReadyProps } from "@/lib/growth/reels-core";
import { REEL_ID_RE } from "@/lib/growth/reels-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function authorized(request: Request): boolean {
  const secrets = [process.env.REELS_AGENT_TOKEN, process.env.CRON_SECRET].filter((s): s is string => Boolean(s));
  const got = request.headers.get("authorization");
  if (!got) return false;
  const gotBuf = Buffer.from(got);
  return secrets.some((s) => {
    const expBuf = Buffer.from(`Bearer ${s}`);
    return gotBuf.length === expBuf.length && timingSafeEqual(gotBuf, expBuf);
  });
}

export async function GET(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const now = new Date();
  const rows = await prisma.adsEvent.findMany({ where: { name: REEL_EVENTS.queue }, orderBy: { createdAt: "asc" }, take: 200 });
  const due = rows
    .map((r) => ({ id: r.id, q: r.props as unknown as QueueProps }))
    .filter(({ q }) => queueItemDue(q, now) && typeof q.reelId === "string" && REEL_ID_RE.test(q.reelId));
  if (!due.length) return NextResponse.json({ items: [] });

  const reelIds = [...new Set(due.map((d) => d.q.reelId))];
  const [readyRows, voicedRows] = await Promise.all([
    typeof prisma.$queryRaw === "function"
      ? prisma.$queryRaw<{ props: unknown }[]>`
          SELECT DISTINCT ON (props->>'reelId') props
          FROM "AdsEvent"
          WHERE name = ${REEL_EVENTS.ready} AND props->>'reelId' = ANY(${reelIds}::text[])
          ORDER BY props->>'reelId', "createdAt" DESC
        `
      : prisma.adsEvent.findMany({ where: { name: REEL_EVENTS.ready }, orderBy: { createdAt: "desc" }, select: { props: true }, take: 500 }),
    typeof prisma.$queryRaw === "function"
      ? prisma.$queryRaw<{ props: unknown }[]>`
          SELECT DISTINCT ON (props->>'reelId') props
          FROM "AdsEvent"
          WHERE name = ${REEL_EVENTS.voiced} AND props->>'reelId' = ANY(${reelIds}::text[])
          ORDER BY props->>'reelId', "createdAt" DESC
        `
      : prisma.adsEvent.findMany({ where: { name: REEL_EVENTS.voiced }, orderBy: { createdAt: "desc" }, select: { props: true }, take: 500 }),
  ]);
  const readyById = new Map<string, ReelReadyProps>();
  for (const row of readyRows) {
    const p = row.props as unknown as ReelReadyProps & { reelId?: string };
    if (p?.reelId && !readyById.has(p.reelId)) readyById.set(p.reelId, p);
  }
  const voicedById = new Map<string, string>();
  for (const row of voicedRows) {
    const p = row.props as { reelId?: string; key?: string } | null;
    if (p?.reelId && p.key && !voicedById.has(p.reelId)) voicedById.set(p.reelId, p.key);
  }

  const picked = due
    .flatMap(({ id, q }) => {
      const ready = readyById.get(q.reelId);
      if (!ready) return [];
      const vk = voicedById.get(q.reelId);
      return [{ id, q, ready, key: vk ?? ready.key, voiced: Boolean(vk) }];
    })
    .slice(0, 20);
  const items = await Promise.all(
    picked.map(async ({ id, q, ready, key, voiced }) => ({
      id,
      ...q,
      voiced,
      videoUrl: await presignGet(key, { seconds: 600 }),
      script: ready.script ?? "",
    })),
  );
  return NextResponse.json({ items });
}

export async function POST(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: "bad json" }, { status: 400 });
  if (body.action === "status" && typeof body.id === "string") {
    const row = await prisma.adsEvent.findFirst({ where: { id: body.id, name: REEL_EVENTS.queue } });
    if (!row) return NextResponse.json({ error: "not found" }, { status: 404 });
    const next = nextQueueState(row.props as unknown as QueueProps, body.ok === true ? { ok: true, postUrl: typeof body.postUrl === "string" ? body.postUrl : undefined } : { ok: false, error: typeof body.error === "string" ? body.error : "failed" }, new Date());
    await prisma.adsEvent.update({ where: { id: row.id }, data: { props: next as unknown as object } });
    return NextResponse.json({ status: next.status, nextAttemptAt: next.nextAttemptAt });
  }
  const reelId = typeof body.reelId === "string" ? body.reelId : "";
  if (!REEL_ID_RE.test(reelId)) return NextResponse.json({ error: "bad reelId" }, { status: 400 });
  const key = `reels/${reelId}/voiced.mp4`;
  if (body.action === "voiced-upload") return NextResponse.json({ key, url: await presignPut(key, "video/mp4") });
  if (body.action === "voiced") {
    const ready = await prisma.adsEvent.findFirst({ where: { name: REEL_EVENTS.ready, props: { path: ["reelId"], equals: reelId } }, select: { id: true } });
    if (!ready) return NextResponse.json({ error: "unknown reel" }, { status: 404 });
    if (!(await headObjectSize(key))) return NextResponse.json({ error: "voiced.mp4 not uploaded" }, { status: 409 });
    await prisma.adsEvent.create({ data: { name: REEL_EVENTS.voiced, props: { reelId, key } } });
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: "unknown action" }, { status: 400 });
}
