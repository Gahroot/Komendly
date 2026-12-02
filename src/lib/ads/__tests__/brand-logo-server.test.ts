import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  update: vi.fn(),
  find: vi.fn(),
  size: vi.fn(),
  head: vi.fn(),
  del: vi.fn(),
  limit: vi.fn(),
  put: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: { brandProfile: { findFirst: m.find, update: m.update } } }));
vi.mock("../storage", () => ({ objectSize: m.size, objectHead: m.head, deleteObject: m.del, presignPut: m.put }));
vi.mock("../abuse", () => ({ rateLimit: m.limit }));

import { removeLogo, saveUploadedLogo, startLogoUpload } from "../brand-logo-server";

const KEY = "ws/w1/brand/b1/logo/abcd1234.png";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const ctx = { workspaceId: "w1", brandId: "b1", key: KEY };

beforeEach(() => {
  Object.values(m).forEach((f) => f.mockReset());
  m.find.mockResolvedValue({ id: "b1", userEdited: {} });
  m.limit.mockResolvedValue(true);
  m.put.mockResolvedValue("https://s3/put");
  m.del.mockResolvedValue(undefined);
});

describe("logo upload, server side", () => {
  it("hands back an upload address only for png/jpg/webp under 5 MB", async () => {
    await expect(startLogoUpload({ workspaceId: "w1", brandId: "b1", bytes: 1000, type: "image/png" })).resolves.toMatchObject({ url: "https://s3/put" });
    await expect(startLogoUpload({ workspaceId: "w1", brandId: "b1", bytes: 1000, type: "image/svg+xml" })).rejects.toMatchObject({ status: 400 });
    await expect(startLogoUpload({ workspaceId: "w1", brandId: "b1", bytes: 6 * 1024 * 1024, type: "image/png" })).rejects.toMatchObject({ status: 400 });
  });
  it("saves the logo when the stored file really is a PNG of the right size", async () => {
    m.size.mockResolvedValue(1234);
    m.head.mockResolvedValue(PNG);
    await saveUploadedLogo(ctx);
    expect(m.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "b1" }, data: expect.objectContaining({ logoKey: KEY }) }));
  });
  it("refuses and deletes a file that is not the picture type it claims (checked by its first bytes)", async () => {
    m.size.mockResolvedValue(50);
    m.head.mockResolvedValue(new TextEncoder().encode("<svg xmlns='x'></svg>"));
    await expect(saveUploadedLogo(ctx)).rejects.toMatchObject({ status: 400 });
    expect(m.del).toHaveBeenCalledWith(KEY);
    expect(m.update).not.toHaveBeenCalled();
  });
  it("refuses a too-big or missing file, and a key from another brand", async () => {
    m.size.mockResolvedValue(6 * 1024 * 1024);
    await expect(saveUploadedLogo(ctx)).rejects.toMatchObject({ status: 400 });
    m.size.mockResolvedValue(null);
    await expect(saveUploadedLogo(ctx)).rejects.toMatchObject({ status: 400 });
    await expect(saveUploadedLogo({ ...ctx, key: "ws/w2/brand/b1/logo/abcd1234.png" })).rejects.toMatchObject({ status: 400 });
    expect(m.update).not.toHaveBeenCalled();
  });
  it("Remove logo saves an empty key, so the website's logo does not come back", async () => {
    await removeLogo({ workspaceId: "w1", brandId: "b1" });
    expect(m.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ logoKey: "" }) }));
  });
});
