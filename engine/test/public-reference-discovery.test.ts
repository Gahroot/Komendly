import { it, expect } from "vitest";
import { publicLeads, publicSources, robotAllows } from "../src/reference-library/public-discovery";

it("selects the specific robots rule and respects longer matching path rules", () => {
  const rules = "User-agent: *\nDisallow: /portfolio/\nAllow: /portfolio/open$\n\nUser-agent: Google\nAllow: /";
  expect(robotAllows(rules, "/portfolio/private")).toBe(false);
  expect(robotAllows(rules, "/portfolio/open")).toBe(true);
  expect(robotAllows(rules, "/portfolio/open/more")).toBe(false);
  expect(robotAllows(`${rules}\n\nUser-agent: KomendlyReferenceLibrary\nAllow: /`, "/portfolio/private")).toBe(true);
});

it("finds canonical source pages only and never treats player or CDN URLs as original posts", () => {
  const source = publicSources[0]!;
  const html = `<a href="/portfolio/local-service/?ads=1">Home &amp; roofing</a><a href="/portfolio/local-service/#video">Home &amp; roofing</a>
  <a href="https://elsewhere.example/portfolio/clip">Other</a><a href="/portfolio/private">Ignore</a><a href="/portfolio/test.mp4">Video</a>
  <script><a href="/portfolio/fabricated">Bad</a></script>`;
  expect([...publicLeads(html, source, (p) => p !== "/portfolio/private")]).toEqual([[`${new URL(source.collection).origin}/portfolio/local-service`, "Home & roofing"]]);
});
