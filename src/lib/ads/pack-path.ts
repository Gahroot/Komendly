import type { AdView } from './run-types';
import { bonusLabel } from './bonus-access';

export type PackArm = 'guide' | 'preview';
export type PackPath = {arm: PackArm; label: string; anchor:'bonus-title'|'locked-pack-title'};

// Only link to the previews already offered on this page. Never touch the assets or create a checkout.
export function packPath(arm: PackArm | null, eligible: boolean, ads: Pick<AdView,'status'|'locked'|'bonusKind'|'lockedPreviewUrl'>[]): PackPath | null {
  if (!eligible || !arm) return null;
  const ready = ads.filter(a=>a.status==='ready' && a.locked && a.lockedPreviewUrl);
  const stories = ready.filter(a=>a.bonusKind==='story').length;
  const videos = ready.filter(a=>a.bonusKind==='motion').length;
  if (stories+videos) return {arm,anchor:'bonus-title',label:bonusLabel({stories,videos})};
  const n = ready.filter(a=>!a.bonusKind).length;
  return n ? {arm,anchor:'locked-pack-title',label:`${n} more ${n===1?'ad':'ads'}`} : null;
}
