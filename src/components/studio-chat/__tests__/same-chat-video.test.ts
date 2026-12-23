// Founder, 23 Dec: "Open the video chat" in the very chat the video is made in only reloaded the page, and Ozzy's own brief showed as if the owner typed it.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ThreadMessage } from "@/lib/studio/thread";
import { messageView } from "@/lib/studio/server";
import { AssistantMessage } from "../message";

const noop = () => undefined;
const reply = (href: string, target = "video") => ({ id: "a1", role: "assistant", content: "It's with the video studio.", status: "done", createdAt: "", uploadIds: [], steps: [], previews: [], question: null, renderIds: [], phase: null, phaseLabel: null, error: null, final: true,
  captain: { steps: [], suggestions: [], final: true, blocks: [{ kind: "work", id: "b1", target, ref: "x", label: "Your new video", status: "queued", href }] } }) as unknown as ThreadMessage;
const html = (m: ThreadMessage) => renderToStaticMarkup(createElement(AssistantMessage, { m, sessionId: "s1", renders: [], isLast: false, busy: false, onSend: noop, onPrefill: noop, onRegenerate: noop }));

describe("a video made in this chat", () => {
  it("shows no card that links back to the page they are on", () => {
    const h = html(reply("/studio/s1"));
    expect(h).toContain("with the video studio");
    expect(h).not.toMatch(/Open the video chat|data-block="work"/);
  });
  it("keeps the card when the video is in another chat, and for ad packs", () => {
    expect(html(reply("/studio/s2"))).toContain("Open the video chat");
    expect(html(reply("/ads/runs/r1", "ads"))).toContain("Open the ad pack");
  });
  it("marks Ozzy's brief to the studio, never the owner's own message", () => {
    const row = (attachments: unknown) => messageView({ id: "u", role: "user", content: "x", status: "done", createdAt: new Date(), attachments, error: null } as never);
    expect(row([{ captainBriefFor: "a1", assistantMessageId: "a2" }]).handoff).toBe(true);
    expect(row([{ uploadId: "f1" }]).handoff).toBeUndefined();
    expect(row([]).handoff).toBeUndefined();
  });
});
