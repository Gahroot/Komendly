// READ-ONLY dry run of ad editing against a real prod ad: loads the ad + its run/brand profile, applies a patch with
// applyEditPatch, re-renders every ratio with the template renderer (no AI: the provider throws on any call) and writes PNGs
// to a folder. Writes NOTHING to the DB or to storage (db.ad.findUnique, storage.get only).
//
// Usage (S3_* come from the engine service env; DATABASE_URL is read from /tmp/.kdb):
//   railway run --service engine -- npx tsx scripts/edit-dry-run.ts <adId> '<patch json>' <outDir>
// <patch json> is one AdEditPatch ({"headline":"..."}) or a batch [{"label":"headline","patch":{...}}, ...] (kit built once).
// Output per ad: <adId>__before-stored__<ratio>.png (the delivered image), <adId>__before-rerender__<ratio>.png (same spec
// re-rendered today), <adId>__<label>__<ratio>.png (patched), and <adId>__report.json (templates, fit, errors).
import fs from "node:fs";
process.env.DATABASE_URL = fs.readFileSync("/tmp/.kdb", "utf8").trim();

const BRAVE = "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser";

async function main() {
  const [adId, patchArg, outDir] = process.argv.slice(2);
  if (!adId || !patchArg || !outDir) throw new Error("usage: edit-dry-run.ts <adId> '<patch json>' <outDir>");
  const path = await import("node:path");
  const os = await import("node:os");
  const { chromium } = await import("playwright");
  const { RATIOS, AdSpecSchema } = await import("../../src/lib/ads/contracts");
  const { AdEditPatchSchema } = await import("../../src/lib/ads/edit-contract");
  const { createDb } = await import("../src/db");
  const { createStorage } = await import("../src/storage/s3");
  const { buildBrandKit } = await import("../src/jobs/brandkit");
  const { applyEditPatch } = await import("../src/jobs/edit-patch");
  const { overridesOf } = await import("../src/render/static/overrides");
  const { pinFieldOf } = await import("../src/jobs/edit");
  const { renderStaticAdWith, TEMPLATE_IDS } = await import("../src/render/static/index");
  type Ratio = (typeof RATIOS)[number];

  const batch: Array<{ label: string; patch: unknown }> = (() => {
    const j = JSON.parse(patchArg) as unknown;
    return Array.isArray(j) ? (j as Array<{ label: string; patch: unknown }>) : [{ label: "patch", patch: j }];
  })();

  const db = createDb();
  const storage = createStorage();
  fs.mkdirSync(outDir, { recursive: true });
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "edit-dry-"));
  const report: Record<string, unknown> = { adId, patches: {} };
  try {
    // READ ONLY
    const ad = await db.ad.findUnique({ where: { id: adId }, include: { run: { include: { brandProfile: true } }, assets: true } });
    if (!ad) throw new Error(`ad ${adId} not found`);
    const vb = (ad.visualBrief ?? {}) as { spec?: unknown; render?: Record<string, unknown> };
    const spec = AdSpecSchema.parse(vb.spec);
    const stored = ad.assets.filter((a) => a.mime === "image/png");
    const ratios = RATIOS.filter((r) => stored.some((a) => a.ratio === r));
    const useRatios: Ratio[] = ratios.length ? [...ratios] : [...RATIOS];
    report.ratios = useRatios;
    report.render = vb.render ?? null;
    report.spec = { layout: spec.visual.layout, assetKeys: spec.visual.assetKeys, headline: spec.headline, body: spec.body, cta: spec.cta };
    report.overrides = overridesOf(ad.visualBrief) ?? null;

    // The brand's assets as the kit sees them (profile first, else extraction), for patch feasibility.
    const prof = ad.run.brandProfile;
    const ex = ad.run.extraction as { assets?: unknown[] } | null;
    const profAssets = prof && Array.isArray(prof.assets) && prof.assets.length ? (prof.assets as unknown[]) : (ex?.assets ?? []);
    const patchAssets = (profAssets as Array<{ key: string; kind: string; hasFace?: boolean; width: number; height: number }>).map((a) => ({ key: a.key, kind: a.kind, hasFace: Boolean(a.hasFace), width: a.width, height: a.height }));
    report.brandAssets = patchAssets;

    // Stored (delivered) images.
    for (const a of stored) {
      const buf = await storage.get(a.storageKey);
      fs.writeFileSync(path.join(outDir, `${adId}__before-stored__${a.ratio.replace(":", "x")}.png`), buf);
    }

    // No AI: any call is a bug in the edit path.
    const provider = {
      name: "codex" as const,
      async text(): Promise<never> { throw new Error("AI text call during an edit"); },
      async image(): Promise<never> { throw new Error("AI image call during an edit"); },
      async health() { return { ok: true }; },
    };
    const browser = await chromium.launch({ executablePath: BRAVE, args: ["--force-color-profile=srgb", "--font-render-hinting=none"] });
    try {
      const render = async (label: string, patchedSpec: typeof spec, overrides: ReturnType<typeof overridesOf>) => {
        // Brand kit with the (possibly new) asset keys first so the 8-asset cap never drops a chosen photo.
        const brand = await buildBrandKit(storage, path.join(work, label), { extraction: ad.run.extraction, profile: prof }, patchedSpec.visual.assetKeys);
        if (label === "before-rerender" && process.env.DRYRUN_SAVE_BRAND === "1") {
          // Inspect which brand photo is which (keys are opaque hashes).
          fs.mkdirSync(path.join(outDir, "_brand"), { recursive: true });
          for (const a of brand.assets) fs.copyFileSync(a.path, path.join(outDir, "_brand", path.basename(a.key)));
        }
        const out: Record<string, unknown> = {};
        for (const ratio of useRatios) {
          try {
            const res = await renderStaticAdWith(browser, { spec: patchedSpec, brand, ratios: [ratio], workDir: path.join(work, label, "out"), provider, ...(overrides ? { overrides } : {}), ...pinFieldOf(ad.visualBrief as never) });
            const png = res.files.find((f) => f.mime === "image/png");
            if (png) fs.copyFileSync(png.path, path.join(outDir, `${adId}__${label}__${ratio.replace(":", "x")}.png`));
            const r = res.reports[0];
            out[ratio] = { template: res.template, rendered: r?.template, field: r?.field, assetKeys: r?.assetKeys, contrast: r?.contrast?.contrast, fitOk: r?.fit.ok, aiCalls: res.usage.length };
          } catch (e) {
            out[ratio] = { error: e instanceof Error ? e.message : String(e) };
          }
        }
        return out;
      };

      (report.patches as Record<string, unknown>)["before-rerender"] = await render("before-rerender", spec, overridesOf(ad.visualBrief));
      for (const { label, patch } of batch) {
        const parsed = AdEditPatchSchema.safeParse(patch);
        if (!parsed.success) { (report.patches as Record<string, unknown>)[label] = { rejected: parsed.error.issues.map((i) => i.message).join("; ") }; continue; }
        const applied = applyEditPatch({ spec, overrides: overridesOf(ad.visualBrief), patch: parsed.data, assets: patchAssets, templates: TEMPLATE_IDS });
        if (!applied.ok) { (report.patches as Record<string, unknown>)[label] = { rejected: applied.code }; continue; }
        (report.patches as Record<string, unknown>)[label] = { patch: parsed.data, spec: { layout: applied.spec.visual.layout, assetKeys: applied.spec.visual.assetKeys }, overrides: applied.overrides ?? null, renders: await render(label, applied.spec, applied.overrides) };
      }
    } finally {
      await browser.close();
    }
  } finally {
    await db.$disconnect();
    fs.rmSync(work, { recursive: true, force: true });
  }
  fs.writeFileSync(path.join(outDir, `${adId}__report.json`), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 1));
}

main().catch((e) => { console.error(e); process.exit(1); });
