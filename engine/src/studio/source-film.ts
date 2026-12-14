import type { BriefUpload } from './brief';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ffmpegPath, run } from '../modules/ezmotion/runtime';

/** A remake of a supplied film is not a generic ad for the last site in the workspace. */
export function sourceFilm(text: string, uploads: BriefUpload[], launchUrl?: string | null) {
  const videos = uploads.filter(u => u.kind === 'video');
  if (launchUrl || videos.length !== 1 || uploads.some(u => u.reference)) return null;
  if (/\b(?:testimonial|talking head|captions? only|audio only|soundtrack only|music only|for (?:my|our) (?:brand|business|store))\b/i.test(text)) return null;
  if (!/\b(?:remake|rebuild|recreate|reimagine|reconstruct|redo|improve (?:this|the|my) (?:launch )?(?:film|video|ad)|better version of (?:this|the|my|our)|make this (?:launch )?(?:video|film|ad) better)\b/i.test(text)) return null;
  return videos[0] ?? null;
}

export const FILM_REVIEW = `Review a reconstruction, not a feed ad. Judge clarity of the action, visual progression and restraint. Clean backgrounds and negative space are not defects. Compare the sequence with the source where supplied. Reject a dominant recurring headline competing with the demonstration, arbitrary wallpaper, a repeated card that replaces an action, or crowded UI. Put these in broken with times, and suggest a concrete change in staging. Do not prescribe a global text enlargement. Only assess what the frames show; do not infer sound or exact timing.`;

/** Sample the upload in the same ten relative intervals as compositionSheet, never a promo exemplar. */
export async function filmSheet(file: string, duration: number | null, signal: AbortSignal) {
  if (!duration || duration < 1 || !Number.isFinite(duration) || signal.aborted) return null;
  const ff = await ffmpegPath();
  if (!ff) return null;
  const dir = await mkdtemp(join(tmpdir(), 'ozzy-source-'));
  try {
    const target = join(dir, 'comparison.jpg');
    const result = await run(ff, ['-v','error','-nostdin','-threads','2','-i',file,'-an','-vf',
      `fps=10/${duration},scale=400:300:force_original_aspect_ratio=decrease,pad=400:300:(ow-iw)/2:(oh-ih)/2,tile=5x2`,
      '-frames:v','1','-q:v','3',target], {signal, timeoutMs: 18000});
    return result.code === 0 ? await readFile(target) : null;
  } finally { await rm(dir, { recursive:true, force:true }); }
}
