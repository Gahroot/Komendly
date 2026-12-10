import { describe, expect, it } from "vitest";
import { AUDIT_HONESTY, auditTarget, buildAuditEmail, freeAuditCta, looksLikeAdAccount, nextSteps, parseFreeAuditInput, siteRead } from "../free-audit";
import { withSystemUtm, getSystem, systemForTouch } from "../systems";
import { EMERGENCY_FLAGS } from "@/lib/ops/control/emergency";
import type { SiteBrand } from "../organic/brand-preview";

const brand = (p: Partial<SiteBrand> = {}): SiteBrand => ({ name: "Acme", domain: "acme.com", description: "We fix roofs fast across the whole county.", logoUrl: "https://acme.com/l.png", imageUrl: null, colors: ["#112233"], phone: null, offer: null, headings: ["Roofs fixed fast"], text: "", ...p });

describe("free audit input", () => {
  it("needs a website and an email; the Facebook link is optional but must be Facebook", () => {
    expect(parseFreeAuditInput({ website: "acme.com", email: "A@B.co" })).toEqual({ ok: true, input: { website: "acme.com", facebook: null, email: "a@b.co" } });
    expect(parseFreeAuditInput({ website: "nope", email: "a@b.co" }).ok).toBe(false);
    expect(parseFreeAuditInput({ website: "acme.com", email: "bad" }).ok).toBe(false);
    expect(parseFreeAuditInput({ website: "acme.com", email: "a@b.co", facebook: "https://evil.com/x" }).ok).toBe(false);
    const ok = parseFreeAuditInput({ website: "acme.com", email: "a@b.co", facebook: "facebook.com/acme" });
    expect(ok.ok && auditTarget(ok.input)).toBe("facebook.com/acme");
  });
  it("scans the website when no Page is given, and names an ad account link as unreadable", () => {
    expect(auditTarget({ website: "acme.com", facebook: null, email: "a@b.co" })).toBe("acme.com");
    expect(looksLikeAdAccount("https://business.facebook.com/adsmanager/manage?act_123")).toBe(true);
    expect(looksLikeAdAccount("facebook.com/acme")).toBe(false);
  });
});

describe("free audit report honesty", () => {
  it("marks what was and wasn't seen on the homepage, never a score", () => {
    const r = siteRead(brand())!;
    expect(r.lines.find((l) => l.label === "A named offer")).toMatchObject({ seen: false });
    expect(r.lines.find((l) => l.label === "A clear first line")).toMatchObject({ seen: true });
    expect(siteRead(null)).toBeNull();
  });
  it("next steps use the read facts and fall back honestly when no ads were found", () => {
    expect(nextSteps(null, siteRead(brand()))[0]).toMatch(/could not find live ads/i);
  });
  it("states it cannot see the ad account and promises no results", () => {
    expect(AUDIT_HONESTY.noAccount).toMatch(/can't see your ad spend/);
    const m = buildAuditEmail({ base: "https://www.komendly.com", token: "t".repeat(24), website: "https://acme.com/x" });
    const all = `${m.subject}\n${m.text}`;
    expect(all).not.toMatch(/guarantee|one[- ]click|\bget \d+ (leads|customers)/i);
    expect(m.text).toContain("only email this audit sends");
  });
});

describe("free audit attribution and kill switch", () => {
  it("every link carries utm_source=free_audit so the scoreboard credits the system", () => {
    const u = new URL(freeAuditCta("https://www.komendly.com", "report"));
    expect(u.searchParams.get("utm_source")).toBe("free_audit");
    expect(u.searchParams.get("utm_campaign")).toBe("free_audit_report");
    expect(systemForTouch({ utm_source: u.searchParams.get("utm_source") })).toBe("free_audit");
    expect(getSystem("free_audit")?.stage).toBe("acquire");
    expect(new URL(withSystemUtm("https://x.com/a", "free_audit")).searchParams.get("utm_source")).toBe("free_audit");
  });
  it("the new send is in the emergency stop", () => {
    expect(EMERGENCY_FLAGS).toContain("sys_free_audit");
  });
});
