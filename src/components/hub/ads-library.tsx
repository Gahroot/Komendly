// The ads library as the owner sees it: one block per pack (heading = website and date), a grid of pictures, one
// Download button per ad and one for the whole pack. Server-rendered from buildAdsLibrary (lib/hub/ads-library.ts).
import Link from "next/link";
import { Download, Film, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { textLinkClass } from "@/components/ui/action-styles";
import { PreviewImage } from "@/components/ads/ad-media";
import { LIBRARY_PACKS, type LibraryAd, type LibraryPack } from "@/lib/hub/ads-library";

const badge = "absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-black/65 px-2 py-0.5 text-xs font-medium text-white";

function AdTile({ ad, pack }: { ad: LibraryAd; pack: LibraryPack }) {
  return (
    <li className="flex min-w-0 flex-col gap-2">
      <Link href={pack.href} aria-label={`Open ${ad.headline}`} className="relative block rounded-2xl focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
        <PreviewImage src={ad.thumbUrl} compact alt={ad.headline} className="aspect-[4/5] w-full rounded-2xl border border-border" imgClassName="object-contain" />
        {ad.locked ? <span className={badge}><Lock aria-hidden className="size-3" /> Locked</span> : ad.motion ? <span className={badge}><Film aria-hidden className="size-3" /> Video</span> : null}
      </Link>
      {ad.downloadUrl ? (
        <Button asChild variant="outline" className="h-11 w-full" data-testid="library-download">
          <a href={ad.downloadUrl} aria-label={`Download ${ad.headline}`}><Download aria-hidden /> Download</a>
        </Button>
      ) : (
        <Button asChild variant="ghost" className="h-11 w-full text-muted-foreground">
          <Link href={pack.href}>See in my pack</Link>
        </Button>
      )}
    </li>
  );
}

function PackBlock({ pack }: { pack: LibraryPack }) {
  const id = `pack-${pack.id}`;
  return (
    <section aria-labelledby={id}>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h2 id={id} className="font-display truncate text-xl font-medium tracking-tight sm:text-2xl">{pack.domain}</h2>
          <p className="mt-0.5 text-sm text-muted-foreground tabular-nums">
            {pack.dateLabel} · {pack.countLabel}{pack.statusLabel ? ` · ${pack.statusLabel}` : ""}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link href={pack.href} className={textLinkClass}>Open pack</Link>
          {pack.zipUrl ? (
            <Button asChild variant="outline" className="h-11">
              <a href={pack.zipUrl} data-testid="library-download-all"><Download aria-hidden /> Download all</a>
            </Button>
          ) : null}
        </div>
      </div>
      {pack.ads.length ? (
        <ul className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {pack.ads.map((ad) => <AdTile key={ad.id} ad={ad} pack={pack} />)}
        </ul>
      ) : (
        <p className="mt-4 rounded-2xl border border-dashed border-border p-4 text-sm text-muted-foreground">Ozzy is still making these ads. They show up here as they finish.</p>
      )}
    </section>
  );
}

export function AdsLibrary({ packs, capped }: { packs: readonly LibraryPack[]; capped?: boolean }) {
  return (
    <div className="space-y-10">
      {packs.map((p) => <PackBlock key={p.id} pack={p} />)}
      {capped ? <p className="text-sm text-muted-foreground">Showing your {LIBRARY_PACKS} newest packs.</p> : null}
      <p className="text-sm text-muted-foreground">
        Looking for a video? Your Ozzy Studio videos are in <Link href="/studio" className="underline underline-offset-4 hover:text-foreground">Ozzy Studio</Link>.
      </p>
    </div>
  );
}
