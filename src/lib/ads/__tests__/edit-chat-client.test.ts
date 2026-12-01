import { describe, expect, it, vi } from "vitest";
import { askEditChat, EDIT_CHAT_NETWORK_MESSAGE, EDIT_CHAT_ODD_MESSAGE } from "../edit-chat-client";
import { describePatch } from "../edit-contract";
import { AdsApiError } from "../run-client";

describe("askEditChat", () => {
  it("posts the sentence to the ad's edit-chat route and returns the proposal", async () => {
    const post = vi.fn(async () => ({ ok: true, patch: { theme: "dark", accent: "#1A73E8" }, summary: "Change dark background; accent colour #1A73E8." }));
    const r = await askEditChat("ad9", "make it dark", undefined, post);
    expect(post).toHaveBeenCalledWith("/api/ads/ads/ad9/edit-chat", { message: "make it dark" }, "POST", undefined);
    expect(r).toEqual({ ok: true, patch: { theme: "dark", accent: "#1A73E8" }, summary: "Change dark background; accent colour #1A73E8." });
  });
  it("a missing summary falls back to the contract's own sentence", async () => {
    const r = await askEditChat("a", "x", undefined, async () => ({ ok: true, patch: { logo: "hide" } }));
    expect(r).toEqual({ ok: true, patch: { logo: "hide" }, summary: describePatch({ logo: "hide" }) });
  });
  it("a refusal is just its message", async () => {
    expect(await askEditChat("a", "x", undefined, async () => ({ ok: false, code: "unsupported", message: "I can't do that one." }))).toEqual({ ok: false, message: "I can't do that one." });
  });
  it("a patch the contract would refuse never reaches the panel", async () => {
    expect(await askEditChat("a", "x", undefined, async () => ({ ok: true, patch: { headline: "Hi", fontSize: 40 }, summary: "x" }))).toEqual({ ok: false, message: EDIT_CHAT_ODD_MESSAGE });
    expect(await askEditChat("a", "x", undefined, async () => ({ ok: true, patch: {} }))).toEqual({ ok: false, message: EDIT_CHAT_ODD_MESSAGE });
    expect(await askEditChat("a", "x", undefined, async () => null)).toEqual({ ok: false, message: EDIT_CHAT_ODD_MESSAGE });
    expect(await askEditChat("a", "x", undefined, async () => ({}))).toEqual({ ok: false, message: EDIT_CHAT_ODD_MESSAGE });
  });
  it("server errors (locked, rate limit, unavailable) show the server's own plain message", async () => {
    const post = async () => { throw new AdsApiError(402, "edit_locked", "Editing ads comes with a paid plan or the one-time editor pass."); };
    expect(await askEditChat("a", "x", undefined, post)).toEqual({ ok: false, message: "Editing ads comes with a paid plan or the one-time editor pass." });
  });
  it("a network failure is a plain message, not an exception", async () => {
    expect(await askEditChat("a", "x", undefined, async () => { throw new TypeError("Failed to fetch"); })).toEqual({ ok: false, message: EDIT_CHAT_NETWORK_MESSAGE });
  });
  it("an aborted request throws so the box can ignore it", async () => {
    const ctl = new AbortController();
    ctl.abort();
    await expect(askEditChat("a", "x", ctl.signal, async () => { throw new DOMException("aborted", "AbortError"); })).rejects.toThrow();
  });
});
