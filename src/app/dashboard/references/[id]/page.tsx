import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { textLinkClass } from "@/components/ui/action-styles";
import { openReference } from "@/lib/reference-library/catalog-server";
import { readReference } from "@/lib/reference-library/contracts";
import { AdsHttpError } from "@/lib/ads/workspace";
import { InspectInterval } from "./inspect-interval";
import { SaveReferenceMoment } from "../library-controls";

export const metadata = { title: { absolute: "Inspect reference" }, robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const timecode = (ms: number) => `${Math.floor(ms / 60_000)}:${(ms % 60_000 / 1000).toFixed(3).padStart(6, "0")}`;

export default async function InspectReferencePage({ params }: { params: Promise<{ id: string }> }) {
  const parsed = readReference.safeParse(await params);
  if (!parsed.success) notFound();
  let ref: Awaited<ReturnType<typeof openReference>>;
  try { ref = await openReference(parsed.data); }
  catch (error) { if (error instanceof AdsHttpError) notFound(); throw error; }
  return (
    <article className="min-w-0 space-y-6">
      <Link href="/dashboard/references" className={textLinkClass}>Back to references</Link>
      <PageHeader title={ref.title} description={`${ref.citation.credit} / ${ref.niche}`} />
      <div>
        {ref.citation.url ? <a href={ref.citation.url} target="_blank" rel="noopener noreferrer" className={textLinkClass}>Open original source</a> : <p className="text-sm text-muted-foreground">Local review. The original publisher link is unknown.</p>}
        <p className="text-sm text-muted-foreground">Performance unknown. {ref.audio.analysis === "publisher_observations" ? "Sound notes are from the publisher." : ref.audio.analysis === "measured_dynamics" ? "Sound notes show measured dynamics, not identified sources or intent." : ref.audio.analysis === "measured_and_publisher_observations" ? "Sound notes distinguish measured dynamics from publisher observations." : "Sound-design analysis isn’t available for this reference."}</p>
      </div>
      <section aria-labelledby="reference-frames" className="space-y-3">
        <h2 id="reference-frames" className="text-lg font-semibold">Timestamped frames</h2>
        {ref.frames.length > 0 ? (
          <ol className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {ref.frames.map(({ path, timestampMs }) => (
              <li key={timestampMs} className="min-w-0">
                <figure className="space-y-1">
                  <Image src={path} width={ref.width ?? 480} height={ref.height ?? 270} alt={`Reference frame at ${timecode(timestampMs)}`} unoptimized className="h-auto w-full rounded-lg border border-border" />
                  <figcaption className="text-sm tabular-nums text-muted-foreground">{timecode(timestampMs)}</figcaption>
                </figure>
              </li>
            ))}
          </ol>
        ) : <p>Frame inspection is not available for this source.</p>}
      </section>
      {ref.availability === "inspectable" && <InspectInterval id={ref.id} listen={ref.audio.playback === "permissioned_excerpt"} width={ref.width ?? 480} height={ref.height ?? 270} />}
      <section aria-labelledby="reference-moments" className="space-y-3">
        <h2 id="reference-moments" className="text-lg font-semibold">Editing moments</h2>
        <ol className="divide-y divide-border border-y border-border">
          {ref.moments.map((m) => (
            <li className="space-y-2 py-4" id={m.id} key={m.id}>
              <h3 className="break-words font-medium"><span className="tabular-nums">{timecode(m.startMs)}</span> {m.technique}</h3>
              <p className="break-words text-sm">{m.observation} <span className="text-muted-foreground">({m.evidence === "measured" ? "Measured signal" : "Publisher observation"})</span></p>
              {m.pictureSync && <p className="break-words text-sm">Picture cue: {m.pictureSync}</p>}
              {m.listenerEffect && <p className="break-words text-sm">Possible listener effect: {m.listenerEffect}</p>}
              {m.layers.length > 0 && <ul className="list-inside list-disc text-sm">{m.layers.map((l, i) => <li key={i} className="break-words">{l.layer.replaceAll("_", " ")}: {l.role}</li>)}</ul>}
              <SaveReferenceMoment id={ref.id} momentId={m.id} />
            </li>
          ))}
        </ol>
      </section>
    </article>
  );
}
