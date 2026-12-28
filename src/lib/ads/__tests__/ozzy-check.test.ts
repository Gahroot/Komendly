import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
import { BOT_PROTECTED } from "@/lib/bot-check/paths";
import { CUSTOMER_OPTIONS, CheckAnswers, JOB_OPTIONS, SPEND_OPTIONS, WHO, checkKind, checkResult, isPreviewKey } from "../ozzy-check";
import { planEmail, safeExtras } from "../ozzy-check-server";

const base: CheckAnswers = { what: "Outdoor lighting in Birmingham", job: 5000, spend: 1000, who: "me", customers: 2, bug: "Too many price shoppers" };

describe("the answer", () => {
  it("is their own spend divided by their own customers", () => {
    const r = checkResult(base);
    expect(r.big).toBe("$500 a customer");
    expect(r.meaning).toContain("about 10% of it");
    expect(r.kind).toBe("good");
  });
  it("rounds a guess instead of showing false cents", () => expect(checkResult({ ...base, customers: 3 }).big).toBe("$330 a customer"));
  it("names each situation", () => {
    expect(checkKind({ ...base, spend: 0 })).toBe("none");
    expect(checkKind({ ...base, customers: null })).toBe("unsure");
    expect(checkKind({ ...base, customers: 0 })).toBe("zero");
    expect(checkKind({ ...base, job: 500 })).toBe("high");
    expect(checkKind({ ...base, job: 2500 })).toBe("mid");
  });
  it("every mix of taps gives a full answer, with nothing broken or promised", () => {
    for (const j of JOB_OPTIONS) for (const s of SPEND_OPTIONS) for (const c of CUSTOMER_OPTIONS) for (const who of WHO) {
      const r = checkResult({ ...base, job: j.value, spend: s.value, customers: c.value, who });
      const all = JSON.stringify(r);
      expect(all).not.toMatch(/NaN|Infinity|undefined|null|guarantee|promise|unlimited|\$0\b/i);
      expect(r.more).toHaveLength(2);
      if (r.kind === "good" || r.kind === "mid") expect(s.value / c.value!).toBeLessThan(j.value / 2);
    }
  });
  it("refuses numbers that aren't on the buttons", () => {
    expect(CheckAnswers.safeParse(base).success).toBe(true);
    expect(CheckAnswers.safeParse({ ...base, spend: 1234 }).success).toBe(false);
    expect(CheckAnswers.safeParse({ ...base, customers: undefined }).success).toBe(false);
  });
});

describe("AI words", () => {
  it("drops anything with a number, price or promise and keeps the rest", () => {
    const x = safeExtras({ reply: "That sounds tiring.", ideas: ["Is your yard dark at night?", "Get 20% off today", "We guarantee more light", "\"Come home to a glowing house\""] });
    expect(x).toEqual({ reply: "That sounds tiring.", ideas: ["Is your yard dark at night?", "Come home to a glowing house"] });
  });
  it("is nothing when there is nothing usable", () => { expect(safeExtras({ reply: "", ideas: [] })).toBeNull(); expect(safeExtras(null)).toBeNull(); });
});

describe("the emailed plan", () => {
  it("never carries what a visitor typed (someone could type another person's address)", () => {
    const m = planEmail({ ...base, what: "BUY PILLS evil.example", bug: "CLICK evil.example" }, "https://www.komendly.com");
    expect(m.text + m.html + m.subject).not.toMatch(/PILLS|evil|CLICK/);
    expect(m.text).toContain("$500 a customer");
  });
});

it("the email form is on BotID's list, or every person would look like a bot", () => expect(BOT_PROTECTED.map((p) => p.path)).toContain("/api/check-my-ads/plan"));
it("preview keys can't reach other flags", () => { expect(isPreviewKey("abcdef123456")).toBe(true); expect(isPreviewKey("x:sys_ozzy")).toBe(false); });
