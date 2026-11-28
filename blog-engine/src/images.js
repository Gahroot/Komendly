// Hero image for new posts: FAL nano-banana-pro (paid, about $0.15 per image), the provider the site's own
// scripts/generate-blog-images.ts uses; keep STYLE in step with it. Optional: without FAL_API_KEY (or on any error)
// the post ships without an image and the site falls back to its generated text card. Never fails a post.
import sharp from 'sharp';

export const HERO = { width: 1600, height: 900, maxBytes: 200 * 1024 };
export const FAL_MODEL = 'fal-ai/nano-banana-pro';

export const STYLE =
  'Wide 16:9 editorial illustration for a marketing blog header. Modern flat-vector style with soft grain, gentle depth and soft glow. ' +
  'Palette: deep ink navy-purple background (#0c0820), electric violet (#7b3cf0) and soft lavender (#a970ff) shapes, warm gold accents (#ffcf4a). ' +
  'Clean composition with breathing room, subject centred. ' +
  'Strictly no text, letters, numbers, words, captions, logos, brand marks or watermarks anywhere. No real brands or products. ' +
  'No realistic human faces or real people: any people are faceless stylised figures or hands. No user-interface screenshots, no charts, no metrics.';

export const falKey = (env = process.env) => env.FAL_API_KEY || env.FAL_KEY || '';
export const heroImageConfigured = (env = process.env) => Boolean(falKey(env));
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
  const base = sharp(input).resize(HERO.width, HERO.height, { fit: 'cover', position: 'attention' });
  for (const quality of [82, 74, 66, 58, 50]) {
    const buf = await base.clone().jpeg({ quality, mozjpeg: true }).toBuffer();
    if (buf.length <= HERO.maxBytes) return buf;
  }
  throw new Error('hero image over 200 KB');
}

/**
 * Generates the hero for a post. Returns { file: { path, data }, image: { src, alt, width, height }, cost } or null
 * (no key, or any failure: logged, never thrown).
 */
export async function generateHeroImage(post, { env = process.env, fetchImpl = fetch, encode = toHeroJpg, log = console } = {}) {
  const key = falKey(env);
  if (!key) { log.log('[image] FAL_API_KEY not set: post ships without a hero image'); return null; }
  try {
    const brief = heroBrief(post);
    const res = await fetchImpl(`https://fal.run/${FAL_MODEL}`, {
      method: 'POST',
      headers: { authorization: `Key ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: `${STYLE}\n\nScene: ${brief.scene}.`, aspect_ratio: '16:9', num_images: 1, resolution: '2K', output_format: 'png' }),
      signal: AbortSignal.timeout(240_000)
    });
    if (!res.ok) throw new Error(`fal ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const url = (await res.json())?.images?.[0]?.url;
    if (!url) throw new Error('fal returned no image');
    const img = await fetchImpl(url, { signal: AbortSignal.timeout(60_000) });
    if (!img.ok) throw new Error(`image download ${img.status}`);
    const data = await encode(Buffer.from(await img.arrayBuffer()));
    return { file: { path: heroFile(post.slug), data }, image: { src: heroSrc(post.slug), alt: brief.alt, width: HERO.width, height: HERO.height }, cost: 0.15 };
  } catch (e) {
    log.error(`[image] hero for ${post.slug} skipped: ${String(e.message).slice(0, 300)}`);
    return null;
  }
}
