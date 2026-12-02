import { unstable_cache } from "next/cache";
import { loadPublishedProof } from "@/lib/ads/proof-loop-server";
import { PROOF_PUBLIC_NOTE } from "@/lib/ads/proof-loop";
import { ProofClip } from "./proof-clip";

// Live customer words (collected by the "How did your ads do?" loop). Word for word, only with the customer's ticked consent,
// only after the checks or the founder's tap. Draws NOTHING until there is at least one: no placeholder, no fake count.
const live = unstable_cache(async () => (await loadPublishedProof(3)).map((i) => ({ id: i.id, displayName: i.displayName, business: i.business, quote: i.quote, hasVideo: i.hasVideo })), ["proof-published"], { revalidate: 300 });

export async function CustomerVoices({ placement }: { placement: string }) {
  const items = await live().catch(() => []);
  if (!items.length) return null;
  return (
    <section className="mx-auto max-w-2xl space-y-4 px-4 sm:px-6" aria-label="What customers say" data-proof-section={placement}>
      {items.map((i) => (
        <figure key={i.id} className="glass flex flex-col items-center gap-4 rounded-2xl p-4 sm:flex-row sm:items-start sm:gap-6 sm:p-5" data-proof="customer">
          {i.hasVideo ? <ProofClip id={i.id} placement={placement} /> : null}
          <figcaption className="min-w-0 space-y-2">
            <blockquote className="font-display text-balance text-lg font-medium leading-snug sm:text-xl">“{i.quote}”</blockquote>
            <p className="text-sm"><span className="font-semibold">{i.displayName}</span>{i.business ? <span className="text-muted-foreground">, {i.business}</span> : null}</p>
            <p className="text-xs text-muted-foreground">{PROOF_PUBLIC_NOTE}</p>
          </figcaption>
        </figure>
      ))}
    </section>
  );
}
