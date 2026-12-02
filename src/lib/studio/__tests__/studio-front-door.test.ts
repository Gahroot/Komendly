import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Nolan (2 Dec): the Studio front door is the conversational chat box. It is the one screen we do not turn into buttons.
describe("Studio front door", () => {
  const src = readFileSync(join(process.cwd(), "src/components/studio-chat/studio-home.tsx"), "utf8");
  it("opens on the chat box (Composer), not a list of start buttons", () => {
    expect(src).toContain("<Composer");
    expect(src).not.toContain("STUDIO_BIG_STARTS");
    expect(src).not.toContain("Pick one and I'll start");
    expect(src).not.toContain("Pick a video to make");
  });
});
