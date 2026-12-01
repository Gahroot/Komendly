import { describe, expect, it, vi } from "vitest";
import { AdsHttpError } from "../workspace";

const handle = vi.fn();
vi.mock("../edit-chat-server", () => ({ handleEditChat: (...a: unknown[]) => handle(...a) }));

import { POST } from "@/app/api/ads/ads/[id]/edit-chat/route";

const call = (body: string) => POST(new Request("http://x.test/api/ads/ads/ad1/edit-chat", { method: "POST", body, headers: { "Content-Type": "application/json" } }), { params: Promise.resolve({ id: "ad1" }) });

describe("POST /api/ads/ads/[id]/edit-chat", () => {
  it("returns the proposal or refusal as JSON, uncached", async () => {
    handle.mockResolvedValueOnce({ ok: true, patch: { logo: "hide" }, summary: "Change hide the logo." });
    const res = await call(JSON.stringify({ message: "hide the logo" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ ok: true, patch: { logo: "hide" }, summary: "Change hide the logo." });
    expect(handle).toHaveBeenLastCalledWith("ad1", { message: "hide the logo" });
    handle.mockResolvedValueOnce({ ok: false, code: "unsupported", message: "nope" });
    expect(await (await call("{}")).json()).toEqual({ ok: false, code: "unsupported", message: "nope" });
  });
  it("a body that isn't JSON reaches the handler as null (it answers 400)", async () => {
    handle.mockResolvedValueOnce({ ok: false, code: "unclear", message: "x" });
    await call("not json");
    expect(handle).toHaveBeenLastCalledWith("ad1", null);
  });
  it("refusals keep the sibling routes' shape {error, code, ...extra} and status", async () => {
    handle.mockRejectedValueOnce(new AdsHttpError(403, "edit_locked", "Editing ads comes with a paid plan or the one-time editor pass.", { reason: "none" }));
    const res = await call("{}");
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "Editing ads comes with a paid plan or the one-time editor pass.", code: "edit_locked", reason: "none" });
  });
  it("an unexpected error is a plain 500 with no details", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    handle.mockRejectedValueOnce(new Error("db password is hunter2"));
    const res = await call("{}");
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("hunter2");
  });
});
