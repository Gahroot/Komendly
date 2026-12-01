import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EditChatBox } from "@/components/ads/edit-chat-box";

const current: { headline: string; body: string | null; cta: string | null; layout: string } = { headline: "Fresh bread daily", body: "Baked at 5am.", cta: "Order now", layout: "minimal_type" };
const html = (over: { disabled?: boolean; current?: typeof current } = {}) =>
  renderToStaticMarkup(createElement(EditChatBox, { adId: "ad1", current, onProposal: () => undefined, ...over }));

// Server render = no SpeechRecognition (like Firefox Android): this is the "mic hidden when unsupported" case.
describe("EditChatBox (server render, no speech support)", () => {
  it("has a labelled box, a 500 character cap, a Send button, and says nothing changes until confirmed", () => {
    const h = html();
    expect(h).toMatch(/<label[^>]*>Tell me what to change<\/label>/);
    expect(h).toMatch(/<textarea[^>]*maxLength="500"|<textarea[^>]*maxlength="500"/i);
    expect(h).toMatch(/<button[^>]*type="submit"[^>]*aria-label="Send"/);
    expect(h).toContain("Nothing changes until you confirm.");
  });
  it("hides the mic button and the voice privacy line when the browser has no speech recognition", () => {
    const h = html();
    expect(h).not.toMatch(/voice typing/i);
    expect(h).not.toContain("built-in speech recognition");
  });
  it("Send starts disabled (nothing typed); examples are offered, and the button example depends on the ad", () => {
    const h = html();
    expect(h).toMatch(/<button[^>]*disabled=""[^>]*aria-label="Send"|<button[^>]*aria-label="Send"[^>]*disabled=""/);
    expect(h).toContain("Make it dark with a blue accent");
    expect(h).toContain("Remove the button text");
    expect(html({ current: { ...current, cta: null } })).toContain("Hide the logo");
  });
  it("disabled locks the box and Send, and offers no examples", () => {
    const h = html({ disabled: true });
    expect(h).toMatch(/<textarea[^>]*disabled=""/);
    expect(h).not.toContain("Make it dark with a blue accent");
  });
  it("never claims results or one-click publishing", () => {
    expect(html()).not.toMatch(/unlimited|one-click|guarantee|leads|sales/i);
  });
});
