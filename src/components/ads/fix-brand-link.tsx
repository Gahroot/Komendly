import Link from "next/link";

export const FIX_BRAND_LABEL = "Something not right? Fix your brand";

/** Small link under a pack's title: wrong logo, colours or words go on the brand page, and the next pack uses them. */
export function FixBrandLink({ brandProfileId }: { brandProfileId: string }) {
  return <Link href={`/ads/brands/${brandProfileId}`} className="inline-block text-sm text-primary underline underline-offset-4">{FIX_BRAND_LABEL}</Link>;
}
