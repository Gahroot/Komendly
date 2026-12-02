import { randomBytes } from "node:crypto";
import type { BrandProfile } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { rateLimit } from "./abuse";
import { isLogoKeyFor, LOGO_SIZE_MESSAGE, LOGO_TYPE_MESSAGE, LOGO_UPLOAD, logoKeyFor, sniffLogoType } from "./brand-logo";
import { deleteObject, objectHead, objectSize, presignPut } from "./storage";
import { AdsHttpError } from "./workspace";

function editedMap(b: Pick<BrandProfile, "userEdited">): Record<string, string> {
  const v = b.userEdited;
  return v && typeof v === "object" && !Array.isArray(v) ? { ...(v as Record<string, string>) } : {};
}

async function brandOf(workspaceId: string, brandId: string) {
  const brand = await prisma.brandProfile.findFirst({ where: { id: brandId, workspaceId } });
  if (!brand) throw new AdsHttpError(404, "not_found", "Not found.");
  return brand;
}

/** Step 1: check the file the browser says it will send, then hand back a one-time upload address. */
export async function startLogoUpload(ctx: { workspaceId: string; brandId: string; bytes: number; type: string }): Promise<{ url: string; key: string }> {
  await brandOf(ctx.workspaceId, ctx.brandId);
  if (!LOGO_UPLOAD.types.includes(ctx.type)) throw new AdsHttpError(400, "type", LOGO_TYPE_MESSAGE);
  if (ctx.bytes > LOGO_UPLOAD.maxBytes) throw new AdsHttpError(400, "size", LOGO_SIZE_MESSAGE);
  if (!(await rateLimit(`logo-upload:${ctx.workspaceId}`, 20, 24 * 3600))) throw new AdsHttpError(429, "limit", "That's enough tries for today. Please come back tomorrow.");
  const key = logoKeyFor(ctx.workspaceId, ctx.brandId, randomBytes(8).toString("hex"), ctx.type);
  return { url: await presignPut(key, { contentType: ctx.type, contentLength: ctx.bytes }), key };
}

/** Step 2: the file is in the bucket. Check the real size and type (first bytes), then save it as the brand's logo. */
export async function saveUploadedLogo(ctx: { workspaceId: string; brandId: string; key: string }): Promise<void> {
  const brand = await brandOf(ctx.workspaceId, ctx.brandId);
  if (!isLogoKeyFor(ctx.key, ctx.workspaceId, ctx.brandId)) throw new AdsHttpError(400, "invalid_input", "That picture didn't upload. Please try again.");
  const size = await objectSize(ctx.key);
  if (size === null || size <= 0) throw new AdsHttpError(400, "missing", "That picture didn't upload. Please try again.");
  const reject = async (message: string, code: string) => {
    await deleteObject(ctx.key).catch(() => undefined);
    throw new AdsHttpError(400, code, message);
  };
  if (size > LOGO_UPLOAD.maxBytes) return reject(LOGO_SIZE_MESSAGE, "size");
  const real = sniffLogoType((await objectHead(ctx.key, 16)) ?? new Uint8Array());
  const ext = ctx.key.split(".").pop();
  const declared = ext === "jpg" ? "image/jpeg" : ext === "webp" ? "image/webp" : "image/png";
  if (real === null || real !== declared) return reject(LOGO_TYPE_MESSAGE, "type");
  await prisma.brandProfile.update({ where: { id: brand.id }, data: { logoKey: ctx.key, userEdited: { ...editedMap(brand), logoKey: new Date().toISOString() } } });
}

/** "Remove logo": "" (not null) so the website's own logo, still stored on older runs, is not brought back. */
export async function removeLogo(ctx: { workspaceId: string; brandId: string }): Promise<void> {
  const brand = await brandOf(ctx.workspaceId, ctx.brandId);
  await prisma.brandProfile.update({ where: { id: brand.id }, data: { logoKey: "", userEdited: { ...editedMap(brand), logoKey: new Date().toISOString() } } });
}
