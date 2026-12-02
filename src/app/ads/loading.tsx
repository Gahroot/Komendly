import { PageSkeleton } from "@/components/ui/page-skeleton";

/** Shown while any /ads page loads: holds the top bar and the centred column the pages use, so nothing jumps. */
export default function AdsLoading() {
  return <PageSkeleton layout="list" count={3} navBar />;
}
