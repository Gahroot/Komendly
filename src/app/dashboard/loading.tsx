import { PageSkeleton } from "@/components/ui/page-skeleton";

/** Shown inside the dashboard menu while a page loads: the same header and grid the pages draw, so nothing jumps. */
export default function DashboardLoading() {
  return <PageSkeleton />;
}
