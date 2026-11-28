/**
 * Blog hero image generator: Codex image generation (gpt-image-2) on the ChatGPT subscription, the same endpoint as the
 * ads engine (engine/src/providers/codex-images.ts) and ezcoder's generate_image tool. No FAL. Reads ~/.codex/auth.json
 * (or $CODEX_HOME/auth.json; log in with `codex login`), never prints or writes it.
 *
 * One on-brand 16:9 hero per post, saved as public/blog/<slug>/hero.jpg (1600x900, < 200 KB; JPG so it also works as
 * og:image / RSS media everywhere; next/image serves AVIF/WebP on the page),
 * and an `image: {src, alt, width, height}` block added to the post's frontmatter (see docs/blog-contract.md).
 * The scene and alt text per post come from scripts/blog-hero-briefs.json (hand-written: alt describes what the image shows).
 * The style prompt is mirrored in blog-engine/src/images.js; keep them in step.
 *
 * Usage:
 *   npx tsx scripts/generate-blog-images.ts --all            # posts without an image block
 *   npx tsx scripts/generate-blog-images.ts --slug=my-post --force
 *   npx tsx scripts/generate-blog-images.ts --all --dry-run
 */
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import { randomUUID } from 'crypto'
import matter from 'gray-matter'
import sharp from 'sharp'
import { config } from 'dotenv'

config({ path: '.env.local' })

const BLOG_DIR = path.join(process.cwd(), 'content/blog')
const PUBLIC_DIR = path.join(process.cwd(), 'public')
const BRIEFS = path.join(process.cwd(), 'scripts/blog-hero-briefs.json')
export const WIDTH = 1600
export const HEIGHT = 900
const MAX_BYTES = 200 * 1024

export const STYLE =
  'Wide 16:9 editorial illustration for a marketing blog header. Modern flat-vector style with soft grain, gentle depth and soft glow. ' +
  'Palette: deep ink navy-purple background (#0c0820), electric violet (#7b3cf0) and soft lavender (#a970ff) shapes, warm gold accents (#ffcf4a). ' +
  'Clean composition with breathing room, subject centred. ' +
  'Strictly no text, letters, numbers, words, captions, logos, brand marks or watermarks anywhere. No real brands or products. ' +
  'No realistic human faces or real people: any people are faceless stylised figures or hands. No user-interface screenshots, no charts, no metrics.'

interface Brief { scene: string; alt: string }

function postFile(slug: string): string | null {
  for (const ext of ['.mdx', '.md']) {
    const f = path.join(BLOG_DIR, slug + ext)
    if (fs.existsSync(f)) return f
  }
  return null
}

function hasImageBlock(raw: string): boolean {
  const img = matter(raw).data.image
  return Boolean(img && typeof img === 'object' && img.src && img.alt)
}

/** Adds/replaces the `image:` block in the YAML frontmatter, leaving every other line untouched. */
export function setImageFrontmatter(raw: string, image: { src: string; alt: string; width: number; height: number }): string {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (!m) throw new Error('no frontmatter')
  const lines = m[1].split('\n')
  const out: string[] = []
  for (let i = 0; i < lines.length; i++) {
    if (/^image:/.test(lines[i])) {
      while (i + 1 < lines.length && /^\s+/.test(lines[i + 1])) i++ // drop nested lines of an old block
      continue
    }
    out.push(lines[i])
  }
  out.push('image:', `  src: ${image.src}`, `  alt: ${JSON.stringify(image.alt)}`, `  width: ${image.width}`, `  height: ${image.height}`)
  return `---\n${out.join('\n')}\n---${raw.slice(m[0].length)}`
}

export async function toHeroJpg(input: Buffer): Promise<Buffer> {
  const base = sharp(input).resize(WIDTH, HEIGHT, { fit: 'cover', position: 'attention' })
  for (const quality of [82, 74, 66, 58, 50]) {
    const buf = await base.clone().jpeg({ quality, mozjpeg: true }).toBuffer()
    if (buf.length <= MAX_BYTES) return buf
  }
  throw new Error('could not get the hero under 200 KB')
}

function codexCreds(): { token: string; accountId?: string } {
  const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex')
  const t = JSON.parse(fs.readFileSync(path.join(home, 'auth.json'), 'utf-8')).tokens ?? {}
  if (!t.access_token) throw new Error('Codex not logged in (run `codex login`)')
  return { token: t.access_token, accountId: t.account_id }
}

/** Codex image call; retries 5xx / network errors up to 4 times with jittered backoff (never 4xx). */
export async function codexImagePng(prompt: string): Promise<Buffer> {
  const { token, accountId } = codexCreds()
  const version = '0.166.0'
  const body = JSON.stringify({ prompt, background: 'opaque', model: 'gpt-image-2', quality: 'high', size: '1536x1024' })
  const turnId = randomUUID()
  for (let attempt = 0; ; attempt++) {
    let res: Response, text: string
    try {
      res = await fetch('https://chatgpt.com/backend-api/codex/images/generations', {
        method: 'POST',
        headers: {
          Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${token}`,
          ...(accountId ? { 'chatgpt-account-id': accountId } : {}),
          originator: 'codex_cli_rs', 'User-Agent': `codex_cli_rs/${version} (${os.type()} ${os.release()}; ${os.arch()})`,
          version, 'x-codex-image-turn-id': turnId,
        },
        body, signal: AbortSignal.timeout(300_000),
      })
      text = await res.text()
    } catch (e) {
      if (attempt >= 4) throw e
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt * (0.9 + Math.random() * 0.2)))
      continue
    }
    if (res.status >= 500 && attempt < 4) { await new Promise((r) => setTimeout(r, 500 * 2 ** attempt * (0.9 + Math.random() * 0.2))); continue }
    if (res.status < 200 || res.status >= 300) throw new Error(`codex image ${res.status}: ${text.slice(0, 200)}`)
    const b64 = (JSON.parse(text) as { data?: { b64_json?: string }[] }).data?.map((d) => d.b64_json).find((x) => typeof x === 'string' && x.length > 0)
    if (!b64) throw new Error('codex image returned no image (possibly moderation)')
    return Buffer.from(b64, 'base64')
  }
}

async function generate(slug: string, brief: Brief, dryRun: boolean): Promise<string> {
  const file = postFile(slug)
  if (!file) return `${slug}: no post file`
  const src = `/blog/${slug}/hero.jpg`
  if (dryRun) return `${slug}: [dry run] ${src}`
  const jpg = await toHeroJpg(await codexImagePng(`${STYLE}\n\nScene: ${brief.scene}.`))
  const out = path.join(PUBLIC_DIR, src)
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, jpg)
  fs.writeFileSync(file, setImageFrontmatter(fs.readFileSync(file, 'utf-8'), { src, alt: brief.alt, width: WIDTH, height: HEIGHT }))
  return `${slug}: ${src} (${Math.round(jpg.length / 1024)} KB)`
}

async function main() {
  const args = process.argv.slice(2)
  const dryRun = args.includes('--dry-run')
  const force = args.includes('--force')
  const only = args.find((a) => a.startsWith('--slug='))?.slice(7)
  const concurrency = Number(args.find((a) => a.startsWith('--concurrency='))?.slice(14) ?? 2)
  if (!only && !args.includes('--all')) {
    console.error('Use --all or --slug=<slug> (plus --force to regenerate, --dry-run to preview)')
    process.exit(1)
  }
  const briefs: Record<string, Brief> = JSON.parse(fs.readFileSync(BRIEFS, 'utf-8'))
  const slugs = (only ? [only] : Object.keys(briefs)).filter((slug) => {
    if (!briefs[slug]) { console.error(`${slug}: no brief in scripts/blog-hero-briefs.json`); return false }
    const file = postFile(slug)
    return force || !file || !hasImageBlock(fs.readFileSync(file, 'utf-8'))
  })
  console.log(`${slugs.length} post(s) to process`)
  let failed = 0
  const queue = [...slugs]
  await Promise.all(Array.from({ length: concurrency }, async () => {
    for (let slug = queue.shift(); slug; slug = queue.shift()) {
      try { console.log(await generate(slug, briefs[slug], dryRun)) }
      catch (e) { failed++; console.error(`${slug}: FAILED ${(e as Error).message}`) }
    }
  }))
  if (!dryRun) console.log(`Done. ${slugs.length - failed} generated, ${failed} failed (Codex subscription, no per-image cost)`)
  if (failed) process.exit(1)
}

if (process.argv[1]?.endsWith('generate-blog-images.ts')) main()
