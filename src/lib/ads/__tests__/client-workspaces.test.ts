import { describe, expect, it } from "vitest";
import { browserWorkspace, pathAfterSwitch } from "@/components/workspaces/workspace-context";
import { billTo, canAddClients, clientLimit, overlayHome, withClients, withHome, withHomes } from "../client-workspaces";
import { canSelfManage } from "../billing-config";

const home = { id: "h", parentWorkspaceId: null, adsPlan: "agency", subscriptionStatus: "active", suspendedAt: null, creditBalance: 90, studioFreeVideos: 0, trialUsedAt: new Date(1), unlimitedUntil: null };
const kid = { id: "k", name: "EaseFolio", parentWorkspaceId: "h", adsPlan: "trial", subscriptionStatus: "none", suspendedAt: null as Date | null, creditBalance: 0, studioFreeVideos: 0, trialUsedAt: null as Date | null, unlimitedUntil: null };
const rows = [home, kid];
const db = { adsWorkspace: {
  findUnique: async ({ where }: { where: { id: string } }) => rows.find((r) => r.id === where.id) ?? null,
  findMany: async ({ where }: { where: { id?: { in: string[] }; parentWorkspaceId?: { in: string[] } } }) => rows.filter((r) => (where.id ? where.id.in.includes(r.id) : where.parentWorkspaceId!.in.includes(r.parentWorkspaceId ?? ""))),
} };

describe("client workspaces", () => {
  it("a client uses its home's plan and credits and keeps its own identity", async () => {
    const k = await withHome(db, kid);
    expect(k).toMatchObject({ id: "k", name: "EaseFolio", parentWorkspaceId: "h", adsPlan: "agency", subscriptionStatus: "active", creditBalance: 90, trialUsedAt: home.trialUsedAt });
    expect(await withHome(db, home)).toBe(home);
  });
  it("fills only fields the row was read with", () => expect(overlayHome({ parentWorkspaceId: "h", adsPlan: "trial" }, home)).toEqual({ parentWorkspaceId: "h", adsPlan: "agency" }));
  it("a missing home means no plan and no free trial, never a fresh account", () => {
    const k = overlayHome(kid, null);
    expect(k).toMatchObject({ adsPlan: "none", subscriptionStatus: "none", creditBalance: 0 });
    expect(k.trialUsedAt).not.toBeNull();
  });
  it("suspending either one stops the client", () => {
    expect(overlayHome(kid, { ...home, suspendedAt: new Date(5) }).suspendedAt).toEqual(new Date(5));
    expect(overlayHome({ ...kid, suspendedAt: new Date(6) }, home).suspendedAt).toEqual(new Date(6));
  });
  it("bills the home, and finds every client a payer covers", async () => {
    expect([await billTo(db, "k"), await billTo(db, "h"), await billTo(db, "gone")]).toEqual(["h", "h", "gone"]);
    expect(await withClients(db, ["h"])).toEqual(["h", "k"]);
    expect((await withHomes(db, [{ workspace: kid }, { workspace: home }])).map((r) => r.workspace.adsPlan)).toEqual(["agency", "agency"]);
  });
  it("Agency can add clients and run their campaigns; other plans need the switch and a live plan", () => {
    expect(canAddClients(home, false)).toBe(true);
    expect(canAddClients({ ...home, adsPlan: "ad_department" }, false)).toBe(false);
    expect(canAddClients({ ...home, adsPlan: "ad_department" }, true)).toBe(true);
    expect(canAddClients({ ...home, subscriptionStatus: "canceled" }, true)).toBe(false);
    expect(clientLimit("agency")).toBe(10);
    expect(canSelfManage(home)).toBe(true);
  });
});

describe("which client this tab shows", () => {
  const view = { homeId: "h", options: [{ id: "h", name: "Home", site: null }, { id: "k", name: "K", site: null }] };
  it("reads the cookie and ignores ids that aren't ours", () => {
    expect(browserWorkspace("a=1; kmd_ws=k; b=2", view)).toBe("k");
    expect(browserWorkspace("kmd_ws=other", view)).toBe("h");
    expect(browserWorkspace("", view)).toBe("h");
  });
  it("never reopens the old client's chat or pack", () => {
    expect(pathAfterSwitch("/studio/abc")).toBe("/studio");
    expect(pathAfterSwitch("/ads/runs/abc")).toBe("/ads/app");
    expect(pathAfterSwitch("/ads/running")).toBe("/ads/running");
    expect(pathAfterSwitch("/dashboard/library")).toBe("/dashboard/library");
  });
});
