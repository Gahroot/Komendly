// Page titles never append " | Komendly": the root layout template would, so these pages use an absolute title.
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({ getCurrentUser: async () => null }));
vi.mock("@/lib/prisma", () => ({ prisma: { outboundLead: { findUnique: async () => null } } }));
vi.mock("next/navigation", () => ({ redirect: () => undefined, useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

import { metadata as login } from "../page";
import { metadata as signup } from "../../signup/page";
import { metadata as forgot } from "../../forgot-password/page";
import { metadata as reset } from "../../reset-password/page";

describe("auth page titles", () => {
  it.each([["login", login], ["signup", signup], ["forgot", forgot], ["reset", reset]])("%s has an absolute title without the site name", (_name, meta) => {
    const title = meta.title as { absolute: string };
    expect(typeof title.absolute).toBe("string");
    expect(title.absolute).not.toMatch(/Komendly/);
    expect(meta.robots).toMatchObject({ index: false });
  });
  it("the reset page sends no referrer (its link carries a one-time token)", () => {
    expect(reset.referrer).toBe("no-referrer");
  });
});
