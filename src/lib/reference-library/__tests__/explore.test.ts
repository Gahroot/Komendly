import { describe, expect, it, vi } from "vitest";
import { displayTitle, exploreInput, parseInterpretation, relevance, SUGGESTIONS } from "../explore";

describe("plain-English reference search", () => {
  it("reads the AI's answer, keeps only valid filters and clean words, and refuses junk", () => {
    const ok = parseInterpretation({ words: ["Whip", "whip", "smash cut!", "x", "bass  hit"], category: "picture", contentClass: null, format: "reel", summary: "Fast whip transitions" });
    expect(ok?.words).toEqual(["whip", "smash cut", "bass  hit"]);
    expect(ok).toMatchObject({ category: "picture", format: "reel" });
    expect(parseInterpretation({ words: [], summary: "nothing" })).toBeNull();
    expect(parseInterpretation({ words: ["a b"], category: "colour", summary: "x" })).toBeNull();
    expect(parseInterpretation("not json")).toBeNull();
  });
  it("scores a title hit above a note hit above a loose substring, and nothing for no words", () => {
    const entry = { title: "Whip pan product launch", niche: "AI and software", credit: "BUCK", notes: "Heavy sub impact on the cut" };
    expect(relevance(entry, [])).toBe(0);
    expect(relevance(entry, ["whip"])).toBeGreaterThan(relevance(entry, ["impact"]));
    expect(relevance(entry, ["impact"])).toBeGreaterThan(relevance(entry, ["zzz"]));
    expect(relevance(entry, ["buck"])).toBe(2);
  });
  it("gives a link-only entry with a junk title a readable one from its address", () => {
    expect(displayTitle("View More", "Visionaery", "https://www.visionaerypro.com/fence-brothers-video-production-case-study")).toBe("Fence brothers");
    expect(displayTitle("Home", "BUCK", "https://buck.co/")).toBe("BUCK work");
    expect(displayTitle("A launch film for a new phone", "BUCK", "https://buck.co/x")).toBe("A launch film for a new phone");
  });
  it("keeps the page size and filters in range", () => {
    expect(exploreInput.parse({}).limit).toBe(24);
    expect(exploreInput.safeParse({ limit: 500 }).success).toBe(false);
    expect(exploreInput.safeParse({ category: "colour" }).success).toBe(false);
    expect(SUGGESTIONS.length).toBeGreaterThanOrEqual(4);
  });
});

describe("exploreLibrary", () => {
  it("falls back to the question's own words when the AI gateway is off, and keeps access checks", async () => {
    vi.resetModules();
    const groupBy = vi.fn(async (a: { by: string[] }) => a.by[0] === "status" ? [{ status: "ready", _count: 1 }, { status: "limited", _count: 1 }] : a.by[0] === "niche" ? [{ niche: "Motion design", _count: 2 }] : [{ [a.by[0]!]: "other", _count: 2 }]);
    const rows = [
      { id: "a", title: "Whip pan launch", niche: "Motion design", format: "motion_design", contentClass: "paid_ad", status: "ready", sourceUrl: "https://x.test/a", durationMs: 12000, width: 1080, height: 1920, moments: [{ id: "m1", category: "picture", technique: "Whip transition", startMs: 1000, endMs: 1500, observation: "Fast whip between rooms", evidence: "measured", layers: [] }], pictureIndex: "whip pan", soundIndex: "", reason: "x", publisher: { credit: "BUCK", allowSound: true } },
      { id: "b", title: "View More", niche: "Motion design", format: "other", contentClass: "organic_edit", status: "limited", sourceUrl: "https://v.example/fence-brothers-video-production-case-study", durationMs: null, width: null, height: null, moments: [], pictureIndex: "", soundIndex: "", reason: "public_discovery", publisher: { credit: "Visionaery", allowSound: false } },
    ];
    vi.doMock("@/lib/prisma", () => ({ prisma: { libraryReference: { groupBy, findMany: vi.fn(async () => rows) }, referenceFrame: { groupBy: vi.fn(async () => [{ referenceId: "a", _min: { timestampMs: 250 } }]) } } }));
    vi.doMock("@/lib/ai-gateway/client", () => ({ gatewayText: vi.fn(async () => { throw new Error("off"); }) }));
    vi.doMock("@/lib/ads/abuse", () => ({ rateLimit: vi.fn(async () => true) }));
    vi.doMock("../catalog-server", () => ({ requireReferenceAccess: vi.fn(async () => ({ workspaceId: "w1", access: "full" })), readyLibraryReference: () => ({ status: "ready" }), framePath: (id: string, t: number) => `/api/reference-library/${id}/frame/${t}` }));
    const { exploreLibrary } = await import("../explore-server");
    const all = await exploreLibrary({});
    expect(all.total).toBe(2);
    expect(all.facets).toMatchObject({ inspectable: 1, linkOnly: 1 });
    const q = await exploreLibrary({ question: "whip transitions between rooms" });
    expect(q.understood).toMatchObject({ by: "words" });
    expect(q.items.map((i) => i.id)).toEqual(["a"]);
    expect(q.items[0]).toMatchObject({ availability: "inspectable", thumb: "/api/reference-library/a/frame/250", match: { technique: "Whip transition" } });
    const link = (await exploreLibrary({ question: "fence" })).items[0];
    expect(link).toMatchObject({ id: "b", availability: "link_only", title: "Fence brothers", thumb: null, match: null });
  });
});
