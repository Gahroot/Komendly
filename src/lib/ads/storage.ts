import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { isMissingObjectError, withRetry } from "./delivery";

/** Presigned URLs never live longer than 10 minutes. */
export const MAX_PRESIGN_SECONDS = 600;

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing env ${name}`);
  return value;
}

let cachedClient: { key: string; s3: S3Client } | null = null;

export function getS3Client(): S3Client {
  const endpoint = env("S3_ENDPOINT");
  const region = process.env.S3_REGION || "auto";
  const forcePathStyle = process.env.S3_URL_STYLE === "path";
  const accessKeyId = env("S3_ACCESS_KEY_ID");
  const secretAccessKey = env("S3_SECRET_ACCESS_KEY");
  const key = `${endpoint}\0${region}\0${forcePathStyle}\0${accessKeyId}\0${secretAccessKey}`;
  if (cachedClient?.key === key) return cachedClient.s3;
  const s3 = new S3Client({ endpoint, region, forcePathStyle, credentials: { accessKeyId, secretAccessKey } });
  cachedClient = { key, s3 };
  return s3;
}

const client = getS3Client;

function safeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 120) || "file";
}

/** Short-lived GET URL; `downloadName` forces an attachment download. */
export async function presignGet(key: string, opts: { seconds?: number; downloadName?: string } = {}): Promise<string> {
  const seconds = Math.min(opts.seconds ?? 300, MAX_PRESIGN_SECONDS);
  const command = new GetObjectCommand({
    Bucket: env("S3_BUCKET"),
    Key: key,
    ResponseContentDisposition: opts.downloadName ? `attachment; filename="${safeFilename(opts.downloadName)}"` : undefined,
  });
  return getSignedUrl(client(), command, { expiresIn: seconds });
}

/** SigV4 maximum (7 days). Only for links handed to the user's own agent/tools (MCP outputs), never for page loads. */
export const MAX_SHARE_PRESIGN_SECONDS = 7 * 24 * 60 * 60;

/** Long-lived GET URL an external service (e.g. a Meta Ads tool) can fetch later. Served inline with its real type. */
export async function presignShareable(key: string, opts: { seconds?: number; contentType?: string } = {}): Promise<string> {
  const seconds = Math.min(opts.seconds ?? MAX_SHARE_PRESIGN_SECONDS, MAX_SHARE_PRESIGN_SECONDS);
  const command = new GetObjectCommand({ Bucket: env("S3_BUCKET"), Key: key, ResponseContentType: opts.contentType });
  return getSignedUrl(client(), command, { expiresIn: seconds });
}

export async function getObjectStream(key: string, signal?: AbortSignal): Promise<ReadableStream<Uint8Array>> {
  const out = await client().send(new GetObjectCommand({ Bucket: env("S3_BUCKET"), Key: key }), { abortSignal: signal });
  if (!out.Body) throw new Error(`Empty object ${key}`);
  return out.Body.transformToWebStream();
}

/** getObjectStream with retries on transient S3 errors (5xx, throttling, network). Missing objects throw at once. */
export async function getObjectStreamWithRetry(key: string, signal?: AbortSignal): Promise<ReadableStream<Uint8Array>> {
  return withRetry(() => getObjectStream(key, signal), { signal });
}

/** HEAD the object: true = exists, false = gone (404). Other errors are retried, then thrown. */
export async function objectExists(key: string): Promise<boolean> {
  try {
    await withRetry(() => client().send(new HeadObjectCommand({ Bucket: env("S3_BUCKET"), Key: key })));
    return true;
  } catch (err) {
    if (isMissingObjectError(err)) return false;
    throw err;
  }
}

/** Short-lived PUT URL so a browser can send one file straight to the bucket (the CORS rule allows komendly.com). The exact size and type are signed in. */
export async function presignPut(key: string, opts: { contentType: string; contentLength: number; seconds?: number }): Promise<string> {
  const seconds = Math.min(opts.seconds ?? 600, MAX_PRESIGN_SECONDS);
  const command = new PutObjectCommand({ Bucket: env("S3_BUCKET"), Key: key, ContentType: opts.contentType, ContentLength: opts.contentLength });
  return getSignedUrl(client(), command, { expiresIn: seconds });
}

/** Size in bytes of a stored object, or null when it is missing. */
export async function objectSize(key: string): Promise<number | null> {
  try {
    const out = await withRetry(() => client().send(new HeadObjectCommand({ Bucket: env("S3_BUCKET"), Key: key })));
    return typeof out.ContentLength === "number" ? out.ContentLength : null;
  } catch (err) {
    if (isMissingObjectError(err)) return null;
    throw err;
  }
}

export async function putObject(key: string, body: Uint8Array | string, contentType: string): Promise<void> {
  await client().send(new PutObjectCommand({ Bucket: env("S3_BUCKET"), Key: key, Body: body, ContentType: contentType }));
}

export function extensionForMime(mime: string): string {
  if (mime === "video/mp4") return "mp4";
  if (mime === "image/jpeg") return "jpg";
  if (mime === "image/webp") return "webp";
  return "png";
}

/** The first `bytes` bytes of a stored object (to recognise a file by its real type). Null when it is missing. */
export async function objectHead(key: string, bytes = 16): Promise<Uint8Array | null> {
  try {
    const out = await withRetry(() => client().send(new GetObjectCommand({ Bucket: env("S3_BUCKET"), Key: key, Range: `bytes=0-${bytes - 1}` })));
    return out.Body ? await out.Body.transformToByteArray() : null;
  } catch (err) {
    if (isMissingObjectError(err)) return null;
    throw err;
  }
}

export async function deleteObject(key: string): Promise<void> {
  await client().send(new DeleteObjectCommand({ Bucket: env("S3_BUCKET"), Key: key }));
}
