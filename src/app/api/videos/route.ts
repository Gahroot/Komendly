import { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { validateSession } from "@/lib/auth";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";

interface MappedVideo {
  id: string;
  reviewerName: string;
  businessName: string;
  reviewText: string;
  rating: number;
  thumbnailUrl: string;
  videoUrl: string;
  aspectRatio: "9:16" | "16:9" | "1:1";
  style: string;
  duration: number;
  createdAt: string;
}

export async function GET(request: NextRequest) {
  try {
    // Validate session
    const cookieStore = await cookies();
    const sessionToken = cookieStore.get("session_token")?.value;

    if (!sessionToken) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const session = await validateSession(sessionToken);
    if (!session) {
      return NextResponse.json({ error: "Invalid session" }, { status: 401 });
    }

    const searchParams = request.nextUrl.searchParams;
    const rawPage = Number.parseInt(searchParams.get("page") || "1", 10);
    const rawPageSize = Number.parseInt(searchParams.get("pageSize") || "12", 10);
    const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.min(100_000, rawPage) : 1;
    const pageSize = Number.isFinite(rawPageSize) ? Math.min(100, Math.max(1, rawPageSize)) : 12;
    const search = searchParams.get("search") || "";
    const sortOrder: "asc" | "desc" = searchParams.get("sortOrder") === "asc" ? "asc" : "desc";
    const offset = (page - 1) * pageSize;

    // Build search filter for GeneratedVideo
    const generatedSearchFilter = search
      ? {
          OR: [
            { review: { businessName: { contains: search, mode: "insensitive" as const } } },
            { review: { reviewerName: { contains: search, mode: "insensitive" as const } } },
          ],
        }
      : {};

    // Build search filter for FalCompositeVideo
    const falSearchFilter = search
      ? {
          OR: [
            { review: { businessName: { contains: search, mode: "insensitive" as const } } },
            { review: { reviewerName: { contains: search, mode: "insensitive" as const } } },
          ],
        }
      : {};

    const searchSql = search
      ? Prisma.sql`AND (strpos(lower(r."businessName"), lower(${search})) > 0 OR strpos(lower(r."reviewerName"), lower(${search})) > 0)`
      : Prisma.empty;
    const orderSql = sortOrder === "asc" ? Prisma.sql`ASC` : Prisma.sql`DESC`;

    // Fetch exact page slice IDs + totals in parallel so deep pages never load page*pageSize rows.
    const [pageRefs, generatedCount, falCount] = await Promise.all([
      prisma.$queryRaw<Array<{ id: string; kind: "generated" | "fal"; createdAt: Date }>>(Prisma.sql`
        SELECT id, kind, "createdAt" FROM (
          SELECT gv.id, 'generated'::text AS kind, gv."createdAt"
          FROM "GeneratedVideo" gv
          JOIN "Review" r ON r.id = gv."reviewId"
          WHERE gv."userId" = ${session.user.id} AND gv.status = 'completed' ${searchSql}
          UNION ALL
          SELECT fv.id, 'fal'::text AS kind, fv."createdAt"
          FROM "FalCompositeVideo" fv
          JOIN "Review" r ON r.id = fv."reviewId"
          WHERE fv."userId" = ${session.user.id} AND fv.status = 'completed' ${searchSql}
        ) combined
        ORDER BY "createdAt" ${orderSql}, id ${orderSql}
        LIMIT ${pageSize} OFFSET ${offset}
      `),
      prisma.generatedVideo.count({
        where: {
          userId: session.user.id,
          status: "completed",
          ...generatedSearchFilter,
        },
      }),
      prisma.falCompositeVideo.count({
        where: {
          userId: session.user.id,
          status: "completed",
          ...falSearchFilter,
        },
      }),
    ]);

    const genIds = pageRefs.filter((x) => x.kind === "generated").map((x) => x.id);
    const falIds = pageRefs.filter((x) => x.kind === "fal").map((x) => x.id);

    const [generatedVideos, falVideos] = await Promise.all([
      genIds.length
        ? prisma.generatedVideo.findMany({
            where: { id: { in: genIds }, userId: session.user.id },
            include: {
              review: {
                select: {
                  reviewerName: true,
                  businessName: true,
                  reviewText: true,
                  rating: true,
                },
              },
            },
          })
        : [],
      falIds.length
        ? prisma.falCompositeVideo.findMany({
            where: { id: { in: falIds }, userId: session.user.id },
            include: {
              review: {
                select: {
                  reviewerName: true,
                  businessName: true,
                  reviewText: true,
                  rating: true,
                },
              },
              actor: {
                select: {
                  name: true,
                  style: true,
                },
              },
            },
          })
        : [],
    ]);

    const mappedByKey = new Map<string, MappedVideo>();
    for (const video of generatedVideos) {
      mappedByKey.set(`generated:${video.id}`, {
        id: video.id,
        reviewerName: video.review.reviewerName,
        businessName: video.review.businessName,
        reviewText: video.review.reviewText,
        rating: video.review.rating,
        thumbnailUrl: video.thumbnailUrl || "",
        videoUrl: video.url || "",
        aspectRatio: video.aspectRatio as "9:16" | "16:9" | "1:1",
        style: video.avatarStyle,
        duration: video.duration || 0,
        createdAt: video.createdAt.toISOString(),
      });
    }
    for (const video of falVideos) {
      mappedByKey.set(`fal:${video.id}`, {
        id: video.id,
        reviewerName: video.review.reviewerName,
        businessName: video.review.businessName,
        reviewText: video.review.reviewText,
        rating: video.review.rating,
        thumbnailUrl: video.thumbnailUrl || "",
        videoUrl: video.finalVideoUrl || "",
        aspectRatio: video.aspectRatio as "9:16" | "16:9" | "1:1",
        style: video.actor?.name || video.actor?.style || "AI Avatar",
        duration: video.actualDuration || 0,
        createdAt: video.createdAt.toISOString(),
      });
    }

    const total = generatedCount + falCount;
    const paginatedVideos = pageRefs
      .map((ref) => mappedByKey.get(`${ref.kind}:${ref.id}`))
      .filter((v): v is MappedVideo => Boolean(v));

    return NextResponse.json({
      videos: paginatedVideos,
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : "Unknown error";
    logger.error({ error: errorMessage }, "Failed to fetch videos");

    return NextResponse.json(
      { error: "Failed to fetch videos" },
      { status: 500 }
    );
  }
}
