import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  adsWorkspace: { findUnique: vi.fn() },
  user: { findUnique: vi.fn() },
  brandProfile: { findFirst: vi.fn() },
  metaConnection: { findMany: vi.fn(), findUnique: vi.fn() },
  marketingMandate: { findMany: vi.fn() },
  metaLead: { updateMany: vi.fn() },
}));
const loadToken = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/ads/mailer", () => ({ appBaseUrl: (u: string) => u, sendAdsMail: vi.fn() }));
vi.mock("@/lib/ads/meta/connection", () => ({ loadMetaToken: loadToken }));

import { leadAlertDeps } from "../server";

const base = "https://komendly.test";
const change = { pageId: "page1", formId: "form1", leadgenId: "lead1", adId: null, createdTime: null };

beforeEach(() => {
  vi.resetAllMocks();
  db.adsWorkspace.findUnique.mockResolvedValue({ ownerId: "owner1", suspendedAt: null });
  db.user.findUnique.mockResolvedValue({ email: "owner@example.test" });
  db.brandProfile.findFirst.mockResolvedValue(null);
  loadToken.mockResolvedValue({ accessToken: "test-token", mode: "graph" });
});

afterEach(() => vi.unstubAllEnvs());

describe("tenant-safe Meta lead routing", () => {
  it("routes only the pinned test form to the reviewer and leaves the Page's other forms alone", async () => {
    vi.stubEnv("META_LEAD_REVIEW_WORKSPACE_ID", "review");
    vi.stubEnv("META_LEAD_REVIEW_OWNER_ID", "owner1");
    vi.stubEnv("META_LEAD_REVIEW_PAGE_ID", "200");
    vi.stubEnv("META_LEAD_REVIEW_FORM_ID", "300");
    const fixture = { ...change, pageId: "200", formId: "300" };
    db.marketingMandate.findMany.mockResolvedValue([]);
    db.metaConnection.findUnique.mockResolvedValue({ pageId: "200", viaPartner: false, adAccountId: null });
    db.metaConnection.findMany.mockResolvedValue([{ workspaceId: "regular" }]);
    const deps = leadAlertDeps(base);
    expect(await deps.ownerForChange({ ...fixture, formId: "999" })).toMatchObject({ workspaceId: "regular" });
    expect(db.metaConnection.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { pageId: "200", adAccountId: { not: null }, workspaceId: { not: "review" } } }));
    expect(await deps.ownerForChange(fixture)).toMatchObject({ workspaceId: "review" });
    db.marketingMandate.findMany.mockResolvedValue([{ workspaceId: "regular", leadEmail: "leads@example.test" }]);
    expect(await deps.ownerForChange(fixture)).toMatchObject({ workspaceId: "regular" });
  });
  it("does not load a token when the form is unrecognized and the Page is shared", async () => {
    db.marketingMandate.findMany.mockResolvedValue([]);
    db.metaConnection.findMany.mockResolvedValue([{ workspaceId: "ws1" }, { workspaceId: "ws2" }]);
    expect(await leadAlertDeps(base).ownerForChange(change)).toBeNull();
    expect(db.metaConnection.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { pageId: "page1", adAccountId: { not: null } }, take: 2 }));
    expect(loadToken).not.toHaveBeenCalled();
  });

  it("uses the connected workspace matching both Page and Team form", async () => {
    db.marketingMandate.findMany.mockResolvedValue([{ workspaceId: "ws1", leadEmail: "leads@example.test" }]);
    db.metaConnection.findUnique.mockResolvedValue({ pageId: "page1" });
    expect(await leadAlertDeps(base).ownerForChange(change)).toMatchObject({ workspaceId: "ws1", email: "leads@example.test", mandate: true });
    expect(db.marketingMandate.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { pageId: "page1", leadFormId: "form1" } }));
    expect(loadToken).toHaveBeenCalledWith("ws1");
    expect(db.metaConnection.findMany).not.toHaveBeenCalled();
  });

  it("does not fall through to a different connection when the matched form's workspace changed its Page", async () => {
    db.marketingMandate.findMany.mockResolvedValue([{ workspaceId: "ws1", leadEmail: "leads@example.test" }]);
    db.metaConnection.findUnique.mockResolvedValue({ pageId: "page2" });
    expect(await leadAlertDeps(base).ownerForChange(change)).toBeNull();
    expect(db.metaConnection.findMany).not.toHaveBeenCalled();
    expect(loadToken).not.toHaveBeenCalled();
  });

  it("routes an unrecognized form on a uniquely connected Page to the workspace owner", async () => {
    db.marketingMandate.findMany.mockResolvedValue([]);
    db.metaConnection.findMany.mockResolvedValue([{ workspaceId: "ws1" }]);
    expect(await leadAlertDeps(base).ownerForChange(change)).toMatchObject({ workspaceId: "ws1", email: "owner@example.test", mandate: false });
  });

  it("claims notifications only for a non-deleted lead in the resolved workspace", async () => {
    db.metaLead.updateMany.mockResolvedValue({ count: 0 });
    expect(await leadAlertDeps(base).claimNotify("row1", "ws1")).toBe(false);
    expect(db.metaLead.updateMany).toHaveBeenCalledWith({ where: { id: "row1", workspaceId: "ws1", deletedAt: null, notifiedAt: null }, data: { notifiedAt: expect.any(Date) } });
  });
});
