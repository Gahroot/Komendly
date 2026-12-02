// Page titles never append " | Komendly". The root layout's title template does that for a plain string title, so every page and
// layout under /ads and /dashboard that sets a title must use `{ absolute: "..." }` (or build its own title in generateMetadata).
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "../../../..");
function walk(dir: string): string[] {
  return readdirSync(path.join(root, dir)).flatMap((f) => {
    if (f === "__tests__" || f === "node_modules") return [];
    const rel = path.join(dir, f);
    return statSync(path.join(root, rel)).isDirectory() ? walk(rel) : /^(page|layout)\.tsx$/.test(f) ? [rel] : [];
  });
}

describe("page titles", () => {
  const files = [...walk("src/app/ads"), ...walk("src/app/dashboard")];
  it("scans a real set of pages", () => {
    expect(files.length).toBeGreaterThan(30);
  });
  it("no page or layout under /ads or /dashboard uses a plain string title (the template would add the site name)", () => {
    const plain: string[] = [];
    for (const f of files) {
      const src = readFileSync(path.join(root, f), "utf8");
      // Only the page's own metadata export: other `title:` keys in a file are card labels and props, not the page title.
      const meta = src.split("\n").filter((l) => /\b(export const metadata|metadata\s*[:=]|return \{ title:)/.test(l));
      if (meta.some((l) => /\btitle:\s*["'`]/.test(l))) plain.push(f);
    }
    expect(plain).toEqual([]);
  });
});
