// The owner's own logo: what may be uploaded, how a file is recognised, and which logo wins. Pure TS (no Prisma, Next or S3).
// The logo lives in BrandProfile.logoKey (no new column). "" means "the owner removed the logo": renders show the business name instead,
// and the crawled logo on older runs is not used again (effectiveLogoKey).

export const LOGO_UPLOAD = { maxBytes: 5 * 1024 * 1024, types: ["image/png", "image/jpeg", "image/webp"] as readonly string[] } as const;

export const LOGO_TYPE_MESSAGE = "Please use a PNG, JPG or WebP picture.";
export const LOGO_SIZE_MESSAGE = "That picture is too big. Please use one under 5 MB.";

const EXTENSIONS: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
export const logoExtension = (mime: string): string => EXTENSIONS[mime] ?? "png";

/** The real picture type from a file's first bytes (the name and the type the browser sent can both be wrong). Null = not PNG, JPG or WebP. */
export function sniffLogoType(head: Uint8Array): "image/png" | "image/jpeg" | "image/webp" | null {
  const is = (offset: number, bytes: number[]) => bytes.every((b, i) => head[offset + i] === b);
  if (head.length >= 8 && is(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (head.length >= 3 && is(0, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (head.length >= 12 && is(0, [0x52, 0x49, 0x46, 0x46]) && is(8, [0x57, 0x45, 0x42, 0x50])) return "image/webp"; // RIFF....WEBP
  return null;
}

/** Plain-words problem with a chosen file (type and size as the browser reports them), or null when it can be sent. */
export function logoFileProblem(file: { type: string; size: number }): string | null {
  if (!LOGO_UPLOAD.types.includes(file.type)) return LOGO_TYPE_MESSAGE;
  if (file.size <= 0) return "That picture is empty. Please pick another.";
  if (file.size > LOGO_UPLOAD.maxBytes) return LOGO_SIZE_MESSAGE;
  return null;
}

/** Where an uploaded logo is stored: the same folder the crawled logo uses (engine storage/keys.ts brandKey). */
export function logoKeyFor(workspaceId: string, brandProfileId: string, nonce: string, mime: string): string {
  return `ws/${workspaceId}/brand/${brandProfileId}/logo/${nonce}.${logoExtension(mime)}`;
}

/** Only a key made for this brand's logo folder may be saved as its logo. */
export function isLogoKeyFor(key: string, workspaceId: string, brandProfileId: string): boolean {
  const prefix = `ws/${workspaceId}/brand/${brandProfileId}/logo/`;
  return key.startsWith(prefix) && /^[A-Za-z0-9_-]+\.(png|jpg|webp)$/.test(key.slice(prefix.length));
}

/** The logo to show and use: the saved brand's own (an owner's upload, or the crawled one), "" = removed, else what an older run's reading found. */
export function effectiveLogoKey(profileKey: string | null | undefined, extractionKey: string | null | undefined): string | null {
  if (profileKey === "") return null;
  return profileKey || extractionKey || null;
}

/** "/api/ads/brands/x/logo?v=abc.png": the file name changes with each upload, so a changed logo is not hidden by the browser's cache. */
export function logoUrlFor(base: string, key: string): string {
  return `${base}?v=${encodeURIComponent(key.split("/").pop() ?? "")}`;
}
