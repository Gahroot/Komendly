import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import IndustryPage, { generateMetadata } from "@/app/ad-examples/[industry]/page";
import InstagramPage from "@/app/ad-examples/[industry]/instagram/page";
import ToolsHub from "@/app/tools/page";
import { TemplateGrid } from "@/components/resources/tool-page";
import { SITE_URL } from "@/lib/site";
import { GENERATED_TRADE_SLUGS } from "../free-ads-trades";
import { LEGACY_TOOL_SLUGS } from "../free-tools";
import { copyFor } from "../organic/copy-library";
import { buildPlan, quizStepHref } from "../organic/playbook-quiz";
import { PLAYBOOKS } from "../trade-playbooks-data";

// Exercise real routes, playbook eligibility and links without any live ads, cache or database.
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/prisma", () => ({ prisma: { industryExample: { findMany: async () => [] } } }));
vi.mock("@/lib/ads/gallery", () => ({ loadGalleryAds: async () => [], summarizeIndustries: () => [] }));
vi.mock("@/lib/growth/free-tools-server", () => ({ freeToolsEnabled: async () => true }));
vi.mock("@/lib/growth/ad-pages-server", () => ({ loadAllGalleryPageStates: async () => [] }));
vi.mock("@/lib/growth/ad-report-server", () => ({ loadAdReport: async () => ({ indexable: false }) }));
vi.mock("@/lib/growth/adlib-report-server", () => ({ loadAdlibReport: async () => ({ indexable: false, byTrade: [] }) }));
vi.mock("@/lib/growth/proof-server", () => ({ loadPublicCaseStudies: async () => [] }));
vi.mock("@/lib/blog", () => ({ getBlogPosts: () => [], getAllTags: () => [], CATEGORIES: [] }));
vi.mock("@/components/studio/fonts", () => ({ fraunces: { variable: "" } }));
vi.mock("@/components/studio/studio-spell", () => ({ StudioRoot: "div" }));
vi.mock("@/components/studio/studio-nav", () => ({ StudioNav: () => null }));
vi.mock("@/components/studio/studio-footer", () => ({ StudioFooter: () => null }));

const links = (html: string) => Array.from(html.matchAll(/<a [^>]*href="([^"]+)"/g), (m) => m[1].replaceAll("&amp;", "&"));
const props = (industry: string) => ({ params: Promise.resolve({ industry }) });
const quiz = (trade: string) => buildPlan({ trade, budget: "small", goal: "calls", hasWebsite: true, reviews: "some", hoursPerWeek: 1 });

describe("public organic entry paths", () => {
  it("keeps hub, quiz and handoff destinations crawlable, canonical and in the sitemap without legacy aliases", async () => {
    const paths = (await sitemap()).map((entry) => entry.url);
    const hub = links(renderToStaticMarkup(await ToolsHub()));
    expect(hub).toContain("/tools/marketing-playbook-quiz");
    expect(hub).toContain("/tools/ad-templates");
    const { rules, sitemap: location } = robots();
    expect(location).toBe(`${SITE_URL}/sitemap.xml`);
    for (const path of ["/tools", "/ad-examples", "/free-ads", ...hub.filter((s) => s.startsWith("/tools/")),
      ...["roofers", ...GENERATED_TRADE_SLUGS].map((s) => `/free-ads/${s}`)]) {
      expect(paths.filter((url) => url === SITE_URL + path), path).toHaveLength(1);
      for (const rule of [rules].flat()) {
        expect([rule.disallow ?? []].flat().some((prefix) => path.startsWith(prefix)), path).toBe(false);
      }
    }
    for (const slug of Object.keys(LEGACY_TOOL_SLUGS)) expect(paths).not.toContain(`${SITE_URL}/tools/${slug}`);
  });

  it("sends every quiz trade to published copy or that trade's indexable example templates", async () => {
    const urls = new Set((await sitemap()).map((entry) => entry.url));
    for (const { slug } of PLAYBOOKS) {
      const step = quiz(slug).steps.find((s) => s.cta === "Browse copy for your trade")!;
      const path = quizStepHref(step.href!, slug);
      expect(path).toBe(copyFor(slug) ? `/ad-copy-library/${slug}` : `/ad-examples/${slug}`);
      expect(urls.has(SITE_URL + path), path).toBe(true);
      if (!copyFor(slug)) {
        const meta = await generateMetadata(props(slug));
        expect(meta.alternates?.canonical).toBe(path);
        expect(meta.robots).not.toMatchObject({ index: false });
      }
    }
    expect(quiz("../admin").steps.some((s) => s.href === "/ad-copy-library")).toBe(true);
  });

  it("attributes template and quiz pack links without putting answers in the query", () => {
    const grid = links(renderToStaticMarkup(createElement(TemplateGrid)));
    expect(grid).toContain("/free-ads?utm_source=free_tool&utm_medium=organic&utm_campaign=ad-templates&utm_content=plain_templates");
    for (const [trade, path] of [["roofers", "/free-ads/roofers"], ["electricians", "/free-ads/electricians"], ["bakeries", "/free-ads"], ["../admin", "/free-ads"]]) {
      const href = quiz(trade).steps.at(-1)!.href!;
      expect(quizStepHref(href, trade)).toBe(`${path}?utm_source=free_tool&utm_medium=organic&utm_campaign=marketing-playbook-quiz&utm_content=result`);
    }
  });

  it("links industry pages directly to matching packs and ad score; retains generic fallback and Instagram campaigns", async () => {
    for (const [trade, path] of [["roofers", "/free-ads/roofers"], ["electricians", "/free-ads/electricians"], ["dentists", "/free-ads/dentists"], ["bakeries", "/free-ads"]]) {
      const hrefs = links(renderToStaticMarkup(await IndustryPage(props(trade))));
      expect(hrefs).toContain("/tools/ad-score");
      expect(hrefs).not.toContain("/tools/ad-copy-grader");
      for (const slot of ["mid", "end"]) {
        expect(hrefs).toContain(`${path}?utm_source=examples&utm_medium=gallery&utm_campaign=${trade}&utm_content=${slot}`);
      }
    }
    const ig = links(renderToStaticMarkup(await InstagramPage(props("plumbers"))));
    expect(ig).toContain("/free-ads/plumbers?utm_source=examples&utm_medium=gallery&utm_campaign=plumbers-instagram&utm_content=mid");
  });
});
