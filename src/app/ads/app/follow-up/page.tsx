import { notFound, redirect } from "next/navigation";
import { loadPreview, previewAvailable, previewOwner } from "@/lib/follow-up/preview-server";
import { PreviewPanel } from "./preview-panel";
import { isPilotShop } from "@/lib/shopify/fixture-payment";
import { liveAvailable, loadLive } from "@/lib/follow-up/live-server";
import { LivePanel } from "./live-panel";

export const metadata = { title: { absolute: "Ozzy follow-up preview" }, robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function FollowUpPreviewPage() {
  if (!previewAvailable()) notFound();
  const owner = await previewOwner();
  if (!owner) redirect("/ads/app");
  const { state, job, installation } = await loadPreview(owner.workspace.id);
  const scopes = installation?.scopes?.split(/[ ,]+/) ?? [];
  const live = liveAvailable() ? await loadLive(owner.workspace.id) : null;
  const panel = <PreviewPanel initial={{ state, job }} shopifyPaymentTest={isPilotShop(installation)} shop={installation?.shopDomain ?? null} hasOrders={scopes.includes("read_orders") || scopes.includes("write_orders")} live={Boolean(live?.state)} />;
  if (!live || (!live.state && !state.rule)) return panel;
  return (
    <div className="bg-[#fbfaff]">
      <div className="mx-auto w-full max-w-5xl px-4 pt-5 sm:px-6">
        <LivePanel state={live.state} summary={live.summary} history={live.history} next={live.next} focus={live.focus} shop={installation?.shopDomain ?? null} canActivate={Boolean(installation && state.rule && !state.rule.paused)} ruleChanged={Boolean(live.state && state.rule && !state.rule.paused && live.state.rules[state.rule.kind]?.version !== `p${state.rule.version}`)} />
      </div>
      {panel}
    </div>
  );
}
