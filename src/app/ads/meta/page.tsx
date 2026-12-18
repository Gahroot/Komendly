import { redirect } from 'next/navigation';
import { adsAuthHref } from '@/lib/ads/auth-flow';
import { AdsHttpError } from '@/lib/ads/workspace';
import { metaSetup } from '@/lib/ads/meta/setup-server';
import { MetaSetup } from '@/components/ads/meta-setup';

export const metadata = { title: { absolute: 'Meta ads' }, robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

export default async function MetaAdsPage() {
  const setup = await metaSetup().catch((error: unknown) => {
    if (error instanceof AdsHttpError && error.status === 401) redirect(adsAuthHref('login', { next:'/ads/meta' }));
    throw error;
  });
  return <MetaSetup initial={setup} />;
}
