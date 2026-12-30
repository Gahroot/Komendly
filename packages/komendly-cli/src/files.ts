import { createWriteStream, openAsBlob } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { Api, ApiError } from "./client.js";

const TRANSFER_TIMEOUT_MS = 5 * 60_000;
const MAX_REDIRECT_HOPS = 5;

const MIMES: Record<string, string> = {
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
};

export function mimeFor(file: string): string | undefined {
  return MIMES[extname(file).toLowerCase()];
}

export interface UploadResult {
  upload_id: string;
  filename: string;
  mime: string;
  bytes: number;
  status: string;
}

interface UploadView {
  id: string;
  filename: string;
  mime: string;
  bytes: number;
  status: string;
}

/** The studio upload handshake: POST /api/studio/uploads -> presigned PUT -> POST /uploads/:id/complete. */
export async function uploadFile(api: Api, file: string, opts: { sessionId?: string; log: (line: string) => void }): Promise<UploadResult> {
  const mime = mimeFor(file);
  if (!mime) throw new ApiError(`Ozzy can use MP4, MOV, WebM, PNG, JPG, WebP, MP3, WAV or M4A files (got ${basename(file)}).`, 415, "unsupported_type");
  let bytes: number;
  try {
    bytes = (await stat(file)).size;
  } catch {
    throw new ApiError(`Can't read ${file}.`, 0, "file_missing");
  }
  const filename = basename(file);
  opts.log(`Uploading ${filename} (${Math.max(1, Math.round(bytes / 1024 / 1024))} MB)…`);
  const start = await api.json<{ upload: UploadView; putUrl: string; headers?: Record<string, string> }>("POST", "/api/studio/uploads", {
    filename,
    mime,
    bytes,
    ...(opts.sessionId ? { sessionId: opts.sessionId } : {}),
  });
  const body = await openAsBlob(file, { type: mime });
  let put: Response;
  try {
    put = await api.fetch(start.putUrl, {
      method: "PUT",
      headers: start.headers ?? { "Content-Type": mime },
      body,
      signal: AbortSignal.timeout(TRANSFER_TIMEOUT_MS),
    });
  } catch {
    throw new ApiError("The upload didn't go through. Check your connection and try again.", 0, "network");
  }
  if (!put.ok) {
    void put.body?.cancel().catch(() => undefined);
    throw new ApiError(`The upload didn't go through (storage returned HTTP ${put.status}). Try again.`, put.status, "upload_failed");
  }
  void put.body?.cancel().catch(() => undefined);
  const done = await api.json<{ upload: UploadView }>("POST", `/api/studio/uploads/${encodeURIComponent(start.upload.id)}/complete`);
  return { upload_id: done.upload.id, filename: done.upload.filename, mime: done.upload.mime, bytes: done.upload.bytes, status: done.upload.status };
}

export function filenameFromDisposition(header: string | null): string | undefined {
  if (!header) return undefined;
  const star = /filename\*=(?:UTF-8'')?([^;]+)/i.exec(header);
  const plain = /filename="?([^";]+)"?/i.exec(header);
  let raw = plain?.[1];
  if (star?.[1]) {
    const encoded = star[1].replace(/"/g, "");
    try {
      raw = decodeURIComponent(encoded);
    } catch {
      raw = encoded;
    }
  }
  const name = raw ? basename(raw.trim()) : "";
  return name && name !== "." && name !== ".." ? name : undefined;
}

/**
 * GET an authenticated download route and save it into `outDir`. Redirects (302 to a presigned URL) are followed
 * manually WITHOUT the bearer key when leaving the API origin, so the key never leaves for the storage host.
 */
export async function downloadTo(api: Api, path: string, outDir: string, fallbackName: string, targetName?: string): Promise<{ path: string; bytes: number }> {
  const apiOrigin = new URL(api.baseUrl).origin;
  let currentUrl = new URL(path, api.baseUrl).toString();
  let res = await api.raw(path, { redirect: "manual", signal: AbortSignal.timeout(TRANSFER_TIMEOUT_MS) });
  let redirected = false;
  let leftOrigin = false;
  for (let hop = 0; res.status >= 300 && res.status < 400; hop++) {
    const location = res.headers.get("location");
    void res.body?.cancel().catch(() => undefined);
    if (!location) throw new ApiError("The download link was missing. Try again.", res.status, "no_location");
    if (hop >= MAX_REDIRECT_HOPS) throw new ApiError("Too many download redirects. Try again.", res.status, "too_many_redirects");
    redirected = true;
    const nextUrl = new URL(location, currentUrl).toString();
    const sameOrigin = new URL(nextUrl).origin === apiOrigin;
    if (!sameOrigin) leftOrigin = true;
    try {
      res = !leftOrigin && sameOrigin && nextUrl.startsWith(apiOrigin)
        ? await api.raw(nextUrl.slice(apiOrigin.length), { redirect: "manual", signal: AbortSignal.timeout(TRANSFER_TIMEOUT_MS) })
        : await api.fetch(nextUrl, { redirect: "manual", signal: AbortSignal.timeout(TRANSFER_TIMEOUT_MS) });
    } catch {
      throw new ApiError("The download didn't go through. Check your connection and try again.", 0, "network");
    }
    currentUrl = nextUrl;
  }
  if (!res.ok) {
    if (redirected) {
      void res.body?.cancel().catch(() => undefined);
      throw new ApiError(`The download link failed (HTTP ${res.status}). Try again.`, res.status, "download_failed");
    }
    throw await api.errorFrom(res);
  }
  const name = targetName ?? filenameFromDisposition(res.headers.get("content-disposition")) ?? fallbackName;
  await mkdir(outDir, { recursive: true });
  const target = join(outDir, name);
  const part = `${target}.part`;
  if (!res.body) throw new ApiError("The download was empty.", res.status, "empty");
  try {
    await pipeline(Readable.fromWeb(res.body as unknown as NodeReadableStream<Uint8Array>), createWriteStream(part));
    await rename(part, target);
  } catch (err) {
    await rm(part, { force: true }).catch(() => undefined);
    throw err;
  }
  return { path: target, bytes: (await stat(target)).size };
}
