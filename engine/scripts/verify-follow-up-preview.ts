// Local-only harness. Assumes the preview is running against the fresh fixture database.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createDb } from "../src/db";
import { claimJobs, completeJob, failJob } from "../src/queue/queue";
import { runFollowUpPreview } from "../src/jobs/follow-up-preview";
import { PREVIEW_JOB } from "../../src/lib/follow-up/preview";
import { classifyFixturePaymentCount, FIXTURE_PAYMENT_COUNT_QUERY, PILOT_API_VERSION, PILOT_SHOP } from "../../src/lib/shopify/fixture-payment";

async function probeThroughShopifyCli() {
  const cli = process.env.OZZY_PILOT_SHOPIFY_CLI;
  const cwd = process.env.OZZY_PILOT_SHOPIFY_PROJECT;
  if (!cli || !cwd) throw new Error("Set the existing Shopify CLI and development-only app project paths.");
  const { stdout } = await promisify(execFile)(cli, ["app", "execute", "--store", PILOT_SHOP, "--version", PILOT_API_VERSION, "--no-input", "--json", "--query", FIXTURE_PAYMENT_COUNT_QUERY], { cwd, timeout: 15_000 });
  const result = classifyFixturePaymentCount(JSON.parse(stdout));
  console.log(JSON.stringify({ shopifyRead: result }));
  return result;
}

const url = "postgresql://ozzy_preview@127.0.0.1:54539/postgres";
if (process.env.DATABASE_URL !== url || process.env.POSTGRES_URL_NON_POOLING !== url) {
  throw new Error("Use only the designated disposable preview database.");
}
const db = createDb();
try {
  if (process.argv.includes("--watch")) {
    console.log("Ozzy local preview worker ready (test jobs only).");
    while (true) {
      const [job] = await claimJobs(db, "preview-local-worker", [PREVIEW_JOB], 1);
      if (!job) { await new Promise((resolve) => setTimeout(resolve, 1200)); continue; }
      try {
        const result = await runFollowUpPreview(db, job, () => new Date(), probeThroughShopifyCli);
        await completeJob(db, job.id, { result, durationMs: 0, costMicros: 0 });
        console.log(JSON.stringify(result));
      } catch {
        await failJob(db, job, "Local test job failed", { durationMs: 0, costMicros: 0 });
      }
    }
  }
  const deadline = Date.now() + 35_000;
  let jobs = await claimJobs(db, "preview-harness", [PREVIEW_JOB], 1);
  while (!jobs.length && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    jobs = await claimJobs(db, "preview-harness", [PREVIEW_JOB], 1);
  }
  const job = jobs[0];
  if (!job) throw new Error("No due background test. Queue one in the browser first.");
  const workspace = await db.adsWorkspace.findUniqueOrThrow({ where: { id: job.workspaceId ?? "" }, select: { ownerId: true } });
  const sessions = await db.session.count({ where: { userId: workspace.ownerId, expiresAt: { gt: new Date() } } });
  if (sessions !== 0) throw new Error("Sign the local fixture owner out before processing the background test.");
  const shopifyPayment = process.argv.includes("--shopify-payment");
  if (shopifyPayment !== (job.payload.scenario === "shopify_payment")) throw new Error("Claimed a different preview scenario than expected.");
  const probe = shopifyPayment ? probeThroughShopifyCli : undefined;
  const result = await runFollowUpPreview(db, job, () => new Date(), probe);
  await completeJob(db, job.id, { result, durationMs: 0, costMicros: 0 });
  const replay = await runFollowUpPreview(db, job, () => new Date(), probe);
  if (shopifyPayment && (result.status !== "simulated" || result.outcome !== "paid" || !("evidence" in result) || result.evidence !== "shopify_test_order_count")) {
    throw new Error("The Shopify test payment was not confirmed and did not stop the follow-up fixture.");
  }
  const expectPaused = process.argv.includes("--expect-paused");
  if (expectPaused ? result.status !== "skipped" || !("reason" in result) || result.reason !== "preview_changed" : result.status !== "simulated" || replay.status !== "skipped") {
    throw new Error("Unexpected preview execution or replay result.");
  }
  console.log(JSON.stringify({ sessions, result, replay }));
} finally {
  await db.$disconnect();
}
