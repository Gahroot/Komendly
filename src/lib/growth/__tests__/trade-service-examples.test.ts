import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { INDUSTRIES } from "../../ads/industries";
import { tradeServiceExample } from "../trade-service-examples";

const batch = ["auto-repair", "chiropractors", "cleaning-services", "dentists", "electricians", "hvac", "landscapers", "med-spas", "painters", "pest-control", "plumbers", "roofers", "solar-installers"];

describe("trade service examples", () => {
  it("covers the curated existing pages, not approximate or seasonal matches", () => {
    expect(INDUSTRIES.map(i => i.slug).filter(tradeServiceExample).sort()).toEqual(batch);
    for (const slug of ["mobile-detailing", "auto-detailing", "storm-roofers", "ig-salons", "unknown"]) {
      expect(tradeServiceExample(slug)).toBeUndefined();
    }
  });

  it.each(batch)("uses the public demo JPEG with the exact %s basename", slug => {
    const example = tradeServiceExample(slug)!;
    expect(example.src).toBe(`/pins/samples/${slug}.jpg`);
    const bytes = readFileSync(join(process.cwd(), "public", example.src));
    expect(bytes.subarray(0, 3).toString("hex")).toBe("ffd8ff");
  });

  it("gives each buyer decision its own pitch, guidance and call to action", () => {
    const examples = batch.map(slug => tradeServiceExample(slug)!);
    const jobs = examples.flatMap(example => example.jobs);
    const distinct = (values: string[]) => expect(new Set(values).size).toBe(values.length);
    expect(examples.every(example => example.jobs.length >= 2)).toBe(true);
    distinct(examples.map(example => example.heading));
    distinct(examples.map(example => example.cta));
    distinct(jobs.map(([label]) => label));
    // Catch repeated guidance even when a template has a different opening hook.
    distinct(jobs.map(([, copy]) => copy.split("”")[1]?.trim() || copy));
  });
});
