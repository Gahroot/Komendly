// Hero image for new posts: Codex image generation (gpt-image-2) on the owner's ChatGPT subscription, called exactly
// like the ads engine (engine/src/providers/codex-images.ts) and ezcoder's generate_image tool. No FAL, $0 marginal.
// Credentials: the same $CODEX_HOME/auth.json Codex CLI keeps (read only, never logged or written).
// Optional: if not logged in (or on any error) the post ships without an image and the site falls back to its
// generated text card. Never fails a post.
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { codexHome } from './codex.js';
import sharp from 'sharp';

export const HERO = { width: 1600, height: 900, maxBytes: 200 * 1024 };
export const IMAGE_MODEL = 'gpt-image-2';
export const CODEX_IMAGES_URL = 'https://chatgpt.com/backend-api/codex/images/generations';
const CODEX_CLIENT_VERSION = '0.166.0';

export const STYLE =
  'Wide 16:9 editorial illustration for a marketing blog header. Modern flat-vector style with soft grain, gentle depth and soft glow. ' +
  'Palette: deep ink navy-purple background (#0c0820), electric violet (#7b3cf0) and soft lavender (#a970ff) shapes, warm gold accents (#ffcf4a). ' +
  'Clean composition with breathing room, subject centred. ' +
  'Strictly no text, letters, numbers, words, captions, logos, brand marks or watermarks anywhere. No real brands or products. ' +
  'No realistic human faces or real people: any people are faceless stylised figures or hands. No user-interface screenshots, no charts, no metrics.';

/** Codex ChatGPT credentials from auth.json (or null). Tokens stay in memory only. */
export async function codexImageCreds(env = process.env) {
  try {
    const j = JSON.parse(await readFile(path.join(codexHome(env), 'auth.json'), 'utf8'));
    const t = j.tokens || {};
    return t.access_token ? { token: t.access_token, accountId: t.account_id } : null;
  } catch { return null; }
}
export const heroImageConfigured = async (env = process.env) => env.BLOG_HERO_IMAGES !== 'off' && Boolean(await codexImageCreds(env));

/** One Codex image call; retries 5xx / network errors up to 4 times with jittered backoff (never 4xx). */
export async function codexImagePng(prompt, creds, { fetchImpl = fetch, size = '1536x1024', sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const body = JSON.stringify({ prompt, background: 'opaque', model: IMAGE_MODEL, quality: 'high', size });
  const turnId = randomUUID();
  for (let attempt = 0; ; attempt++) {
    let res, text;
    try {
      res = await fetchImpl(CODEX_IMAGES_URL, {
        method: 'POST',
        headers: {
          Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${creds.token}`,
          ...(creds.accountId ? { 'chatgpt-account-id': creds.accountId } : {}),
          originator: 'codex_cli_rs', 'User-Agent': `codex_cli_rs/${CODEX_CLIENT_VERSION} (${os.type()} ${os.release()}; ${os.arch()})`,
          version: CODEX_CLIENT_VERSION, 'x-codex-image-turn-id': turnId
        },
        body, signal: AbortSignal.timeout(300_000)
      });
      text = await res.text();
    } catch (e) {
      if (attempt >= 4) throw e;
      await sleep(Math.floor(500 * 2 ** attempt * (0.9 + Math.random() * 0.2)));
      continue;
    }
    if (res.status >= 500 && attempt < 4) { await sleep(Math.floor(500 * 2 ** attempt * (0.9 + Math.random() * 0.2))); continue; }
    if (res.status < 200 || res.status >= 300) throw new Error(`codex image ${res.status}: ${text.slice(0, 200)}`);
    const b64 = JSON.parse(text)?.data?.map((d) => d.b64_json).find((x) => typeof x === 'string' && x.length > 0);
    if (!b64) throw new Error('codex image returned no image (possibly moderation)');
    return Buffer.from(b64, 'base64');
  }
}
export const heroFile = (slug) => `public/blog/${slug}/hero.jpg`;
export const heroSrc = (slug) => `/blog/${slug}/hero.jpg`;

const clean = (s) => String(s || '').replace(/[<>{}]/g, '').replace(/\s+/g, ' ').trim();

/** Scene + alt text: the writer's `image` brief when usable, else a neutral topic scene. */
export function heroBrief(post) {
  const b = post.image_brief || {};
  const scene = clean(b.scene), alt = clean(b.alt);
  if (scene.length >= 20 && alt.split(' ').length >= 5) return { scene, alt: alt.slice(0, 200) };
  const topic = clean(post.primary_keyword || post.title);
  return {
    scene: `an abstract composition of floating ad cards, video frames and gold stars arranged around a glowing centre, representing ${topic}`,
    alt: `Abstract illustration of floating ad cards, video frames and gold stars representing ${topic}`.slice(0, 200)
  };
}

export async function toHeroJpg(input) {
  const { data, info } = await sharp(input)
    .resize(HERO.width, HERO.height, { fit: 'cover', position: 'attention' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  for (const quality of [82, 74, 66, 58, 50]) {
    const buf = await sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } })
      .jpeg({ quality, mozjpeg: true })
      .toBuffer();
    if (buf.length <= HERO.maxBytes) return buf;
  }
  throw new Error('hero image over 200 KB');
}

/**
 * Generates the hero for a post. Returns { file: { path, data }, image: { src, alt, width, height }, cost } or null
 * (no key, or any failure: logged, never thrown).
 */
export async function generateHeroImage(post, { env = process.env, fetchImpl = fetch, encode = toHeroJpg, log = console, creds, sleep } = {}) {
  if (env.BLOG_HERO_IMAGES === 'off') return null;
  const c = creds === undefined ? await codexImageCreds(env) : creds;
  if (!c) { log.log('[image] Codex not logged in: post ships without a hero image'); return null; }
  try {
    const brief = heroBrief(post);
    const png = await codexImagePng(`${STYLE}\n\nScene: ${brief.scene}.`, c, { fetchImpl, sleep });
    const data = await encode(png);
    return { file: { path: heroFile(post.slug), data }, image: { src: heroSrc(post.slug), alt: brief.alt, width: HERO.width, height: HERO.height }, cost: 0 };
  } catch (e) {
    log.error(`[image] hero for ${post.slug} skipped: ${String(e.message).slice(0, 300)}`);
    return null;
  }
}
