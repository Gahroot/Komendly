// The "I haven't posted them yet" / "too early" screens: where they send the person, and that the newest finished pack is read on the server.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  adsWorkspace: { findFirst: vi.fn() },
  brandProfile: { findFirst: vi.fn() },
  adRun: { findFirst: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/ads/credits", () => ({ applyCreditMutation: vi.fn(), grantEditorPass: vi.fn() }));
vi.mock("@/lib/ai-gateway/client", () => ({ gatewayText: vi.fn() }));
vi.mock("@/lib/ads/storage", () => ({ presignGet: vi.fn() }));

import { OzzyShare } from "@/components/hub/ozzy-share";
import { shareNext } from "../proof-loop";
import { proofPerson } from "../proof-loop-server";

const page = (answer: "early" | "not_posted" | "results", runId: string | null) => renderToStaticMarkup(createElement(OzzyShare, { answer, firstName: "Sam", brand: "Acme", runId, already: false }));
const gold = (h: string) => (h.match(/spellbar__cta/g) ?? []).length;

describe("shareNext", () => {
  it("not posted yet: the guide, open, on the newest pack", () => {
    expect(shareNext("not_posted", "run9")).toEqual({ href: "/ads/runs/run9#launch-guide", label: "Show me how" });
  });
  it("too early: the pack itself, no guide", () => {
    expect(shareNext("early", "run9")).toMatchObject({ href: "/ads/runs/run9" });
    expect(shareNext("early", "run9")?.href).not.toContain("#");
  });
  it("no finished pack, or an answer with a form: nothing extra", () => {
    expect(shareNext("not_posted", null)).toBeNull();
    expect(shareNext("early", null)).toBeNull();
    expect(shareNext("results", "run9")).toBeNull();
  });
});

describe("share page", () => {
  it("not posted + a pack: 'Here's how to post them' with ONE gold button to the guide; no 'reply to my email' as the way forward", () => {
    const h = page("not_posted", "run9");
    expect(h).toContain("Here&#x27;s how to post them");
    expect(h).toContain('href="/ads/runs/run9#launch-guide"');
    expect(gold(h)).toBe(1);
    expect(h).not.toContain("Back to my ads");
  });
  it("not posted, no pack: the old screen, Back to my ads", () => {
    const h = page("not_posted", null);
    expect(h).toContain("Back to my ads");
    expect(h).toContain('href="/ads/app"');
    expect(h).not.toContain("launch-guide");
  });
  it("too early: Back to my ads stays the gold button, plus a plain link to the pack without the guide", () => {
    const h = page("early", "run9");
    expect(h).toContain("Back to my ads");
    expect(gold(h)).toBe(1);
    expect(h).toContain('href="/ads/runs/run9"');
    expect(h).not.toContain("launch-guide");
    expect(page("early", null)).not.toContain("/ads/runs/");
  });
  it("never one-click, unlimited or a promise", () => {
    expect(page("not_posted", "run9") + page("early", "run9")).not.toMatch(/one-click|unlimited|guarantee/i);
  });
});

describe("proofPerson reads the newest finished pack on the server", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.user.findUnique.mockResolvedValue({ id: "u1", name: "Sam Smith" });
    db.adsWorkspace.findFirst.mockResolvedValue({ id: "w1", name: "Acme" });
    db.brandProfile.findFirst.mockResolvedValue({ name: "Acme Plumbing" });
  });
  it("returns the newest completed/partial pack that has ready ads (not gift or nurture)", async () => {
    db.adRun.findFirst.mockResolvedValue({ id: "run9" });
    expect(await proofPerson("u1")).toMatchObject({ workspaceId: "w1", firstName: "Sam", brand: "Acme Plumbing", runId: "run9" });
    const q = db.adRun.findFirst.mock.calls[0]![0];
    expect(q.where).toMatchObject({ workspaceId: "w1", status: { in: ["completed", "partial"] }, kind: { notIn: ["gift", "nurture"] }, ads: { some: { status: "ready" } } });
    expect(q.orderBy).toEqual({ createdAt: "desc" });
  });
  it("no finished pack = null (the page keeps Back to my ads); a lookup error never breaks the page", async () => {
    db.adRun.findFirst.mockResolvedValue(null);
    expect((await proofPerson("u1"))?.runId).toBeNull();
    db.adRun.findFirst.mockRejectedValue(new Error("db"));
    expect((await proofPerson("u1"))?.runId).toBeNull();
  });
});
