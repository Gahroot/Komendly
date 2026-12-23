import { describe, expect, it } from "vitest";
import { applyEvent, threadOrder, type ThreadMessage } from "../thread";

const m = (id: string, role: "user" | "assistant", x: Partial<ThreadMessage> = {}) => ({ id, role, content: id, status: "done", createdAt: "", uploadIds: [], steps: [], previews: [], question: null, renderIds: [], phase: null, phaseLabel: null, error: null, final: true, ...x }) as ThreadMessage;
const ids = (l: ThreadMessage[]) => l.map((x) => x.id);

describe("messages sent while Ozzy works", () => {
  const list = [m("u1", "user"), m("a1", "assistant", { status: "streaming" }), m("u2", "user", { status: "queued" })];
  it("wait under everything until he reads them, then sit above the reply they changed", () => {
    expect(ids(threadOrder(list).thread)).toEqual(["u1", "a1"]);
    expect(ids(threadOrder(list).waiting)).toEqual(["u2"]);
    const read = applyEvent(list, { id: "1", messageId: "a1", type: "steer", data: { userMessageId: "u2" } });
    expect(ids(threadOrder(read).thread)).toEqual(["u1", "u2", "a1"]);
    expect(threadOrder(read).waiting).toEqual([]);
    // Replayed after a reconnect: nothing changes.
    expect(applyEvent(read, { id: "1", messageId: "a1", type: "steer", data: { userMessageId: "u2" } })).toBe(read);
  });
  it("an ordinary chat keeps its order and identity", () => {
    const plain = [m("u1", "user"), m("a1", "assistant")];
    expect(threadOrder(plain).thread).toBe(plain);
  });
});
