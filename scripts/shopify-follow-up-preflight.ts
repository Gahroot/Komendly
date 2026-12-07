// Read-only. Inject an authorized token via the environment; never put it on the command line.
import { inspectPilotFixtureOrder, inspectShopifyInstallation } from "../src/lib/shopify/follow-up-preflight";

async function main() {
  try {
    const checkFixture = process.argv.includes("--fixture");
    const inspect = checkFixture ? inspectPilotFixtureOrder : inspectShopifyInstallation;
    const snapshot = await inspect(
      process.env.SHOPIFY_TEST_SHOP?.trim() ?? "",
      process.env.SHOPIFY_ADMIN_ACCESS_TOKEN?.trim() ?? "",
    );
    console.log(JSON.stringify(snapshot, null, 2));
    if (!snapshot.hasOrderScope || (checkFixture && (!("fixture" in snapshot) || snapshot.fixture !== "ready"))) process.exitCode = 1;
  } catch {
    // 3rd-party responses can contain sensitive data; do not dump exceptions or responses.
    console.error("Could not inspect Shopify. Check SHOPIFY_TEST_SHOP, the authorized SHOPIFY_ADMIN_ACCESS_TOKEN, and network access.");
    process.exitCode = 1;
  }
}

void main();
