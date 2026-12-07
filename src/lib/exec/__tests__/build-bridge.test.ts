import { describe, expect, it } from "vitest";
import { buildStatusFromCoder, coderKeyFor, coderTaskFor } from "../build-bridge";

const req = { id: "b1", props: { title: "Etsy fallback", kind: "fix", spec: "Paid runs must not fail on blocked sites.", acceptance: ["Etsy 403 uses fallback"], objectiveId: "o1", status: "pending" } };
describe("exec build -> ops-coder bridge", () => {
  it("files a complete pending request once, as an ops-coder code_fix", () => {
    const t = coderTaskFor(req)!;
    expect(t).toMatchObject({ kind: "code_fix", key: "build:b1", severity: "p3", area: "unknown", createdBy: "exec" });
    expect(String(t.detail)).toContain("- Etsy 403 uses fallback");
    expect(coderTaskFor({ id: "b1", props: { ...req.props, coderKey: coderKeyFor("b1") } })).toBeNull();
    expect(coderTaskFor({ id: "b2", props: { ...req.props, acceptance: [] } })).toBeNull();
    expect(coderTaskFor({ id: "b3", props: { ...req.props, status: "in_progress" } })).toBeNull();
  });
  it("copies the coder's terminal result back; a dry-run ship is blocked, not done", () => {
    const routed = { id: "b1", props: { ...req.props, status: "sent_to_coder", coderKey: "build:b1" } };
    const now = new Date("2026-12-08T00:00:00Z");
    expect(buildStatusFromCoder(routed, [{ key: "build:b1", status: "claimed" }], now)).toBeNull();
    expect(buildStatusFromCoder(routed, [{ key: "build:b1", status: "shipped", note: "ok", commit: "abc" }], now)).toMatchObject({ status: "done", commit: "abc" });
    expect(buildStatusFromCoder(routed, [{ key: "build:b1", status: "shipped", note: "[DRY RUN] diff" }], now)).toMatchObject({ status: "blocked", coderStatus: "shipped" });
    expect(buildStatusFromCoder(routed, [{ key: "build:b1", status: "needs_human", note: "touches prisma" }], now)).toMatchObject({ status: "blocked" });
  });
});
