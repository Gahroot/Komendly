// /ads/start signed out: new people go to sign-up (which resumes the run), signed-in people are not redirected.
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ user: null as { id: string } | null }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: async () => h.user }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect:${to}`); }, useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/ads/ads-nav", () => ({ AdsNav: () => null }));
vi.mock("@/components/ads/start-run-runner", () => ({ StartRunRunner: () => null }));
vi.mock("@/components/ads/bfcm-offer", () => ({ BfcmBanner: () => null }));

import AdsStartPage from "../page";

const redirectTarget = async (sp: Record<string, string | undefined>): Promise<string> => {
  try {
    await AdsStartPage({ searchParams: Promise.resolve(sp) });
  } catch (e) {
    return (e as Error).message.replace(/^redirect:/, "");
  }
  return "";
};

beforeEach(() => { h.user = null; });

describe("signed-out /ads/start", () => {
  it("with ?url= goes to ads sign-up and keeps the same start link in ?next", async () => {
    const to = await redirectTarget({ url: "https://www.joesplumbing.com", goal: "auto" });
    expect(to.startsWith("/ads/signup?next=")).toBe(true);
    expect(new URL(to, "https://www.komendly.com").searchParams.get("next")).toBe("/ads/start?url=https%3A%2F%2Fwww.joesplumbing.com&goal=auto");
  });
  it("without ?url= goes to plain ads sign-up (which lands on /ads/app)", async () => {
    expect(await redirectTarget({})).toBe("/ads/signup");
  });
  it("never sends anyone to the 'Welcome back' sign-in, /register or /dashboard", async () => {
    for (const sp of [{}, { url: "x.com" }, { goal: "auto" }]) expect(await redirectTarget(sp)).not.toMatch(/\/ads\/login|\/register|\/dashboard/);
  });
  it("signed in: no redirect (the page renders and starts the run exactly as before)", async () => {
    h.user = { id: "u1" };
    expect(await redirectTarget({ url: "x.com" })).toBe("");
  });
});
