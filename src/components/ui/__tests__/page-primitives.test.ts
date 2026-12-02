// The shared page pieces (PageHeader, EmptyState, InlineError, PageSkeleton): what they draw, as static markup.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Film } from "lucide-react";
import { PageHeader } from "../page-header";
import { EmptyState } from "../empty-state";
import { DEFAULT_ERROR_MESSAGE, InlineError } from "../inline-error";
import { PageSkeleton } from "../page-skeleton";

const render = (el: React.ReactElement) => renderToStaticMarkup(el);
const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();

describe("PageHeader", () => {
  it("one h1 with the title, one line under it, the action on the right", () => {
    const h = render(createElement(PageHeader, { title: "My ads", description: "Every ad Ozzy made for you.", action: createElement("a", { href: "/ads/app" }, "Make new ads") }));
    expect((h.match(/<h1/g) ?? []).length).toBe(1);
    expect(h).toMatch(/<h1[^>]*class="[^"]*font-display[^"]*"[^>]*>My ads<\/h1>/);
    expect(text(h)).toContain("Every ad Ozzy made for you.");
    expect(h).toContain('href="/ads/app"');
    expect(h).not.toContain("<a href=\"undefined\"");
  });
  it("shows a back link only when asked, with a 44px tap target", () => {
    expect(render(createElement(PageHeader, { title: "Brand" }))).not.toContain("Back");
    const h = render(createElement(PageHeader, { title: "Brand", backHref: "/ads/brands", backLabel: "Your brands" }));
    expect(h).toContain('href="/ads/brands"');
    expect(text(h)).toContain("Your brands");
    expect(h).toContain("min-h-11");
  });
  it("leaves out the description and action wrappers when not given", () => {
    const h = render(createElement(PageHeader, { title: "Settings" }));
    expect(h).not.toContain("<p");
    expect(h).not.toContain("shrink-0");
  });
});

describe("EmptyState", () => {
  it("an icon, one line, ONE gold button that is a link when it has an href", () => {
    const h = render(createElement(EmptyState, { icon: Film, title: "You have no ads yet.", description: "Paste your website to make 10.", action: { label: "Make my first ads", href: "/ads/app" } }));
    expect(h).toContain("<svg");
    expect(text(h)).toContain("You have no ads yet.");
    expect(text(h)).toContain("Paste your website to make 10.");
    expect((h.match(/spellbar__cta/g) ?? []).length).toBe(1);
    expect(h).toMatch(/<a [^>]*href="\/ads\/app"[^>]*>Make my first ads<\/a>/);
    expect(h).not.toContain("<button");
  });
  it("a button when it has an onClick; the secondary is a quiet text link, never a second gold button", () => {
    const h = render(createElement(EmptyState, { icon: Film, title: "No videos yet.", action: { label: "Try again", onClick: () => undefined }, secondary: { label: "Your brands", href: "/ads/brands" } }));
    expect(h).toContain("<button");
    expect(h).toContain('href="/ads/brands"');
    expect((h.match(/spellbar__cta/g) ?? []).length).toBe(1);
  });
});

describe("InlineError", () => {
  it("plain message in an alert, with a 'Try again' button when it can retry", () => {
    const h = render(createElement(InlineError, { message: "We couldn't load your ads just now.", onRetry: () => undefined }));
    expect(h).toContain('role="alert"');
    expect(text(h)).toContain("We couldn't load your ads just now.");
    expect(h).toMatch(/<button[^>]*>Try again<\/button>/);
  });
  it("a server page retries with a link; with no way to retry there is no button at all", () => {
    expect(render(createElement(InlineError, { retryHref: "/dashboard/library" }))).toMatch(/<a [^>]*href="\/dashboard\/library"[^>]*>Try again<\/a>/);
    const h = render(createElement(InlineError, {}));
    expect(text(h)).toContain(DEFAULT_ERROR_MESSAGE);
    expect(h).not.toContain("<button");
    expect(h).not.toContain("<a ");
  });
});

describe("PageSkeleton", () => {
  it("announces loading, holds a header and the tiles, and draws nothing real", () => {
    const h = render(createElement(PageSkeleton, { count: 6 }));
    expect(h).toContain('role="status"');
    expect(h).toContain('aria-busy="true"');
    expect(text(h)).toBe("Loading…");
    expect((h.match(/data-slot="skeleton"/g) ?? []).length).toBe(2 + 6 * 2);
    expect(h).not.toContain("<h1");
  });
  it("list layout draws rows; navBar reserves the 56px /ads top bar and its column", () => {
    const rows = render(createElement(PageSkeleton, { layout: "list", count: 3 }));
    expect((rows.match(/data-slot="skeleton"/g) ?? []).length).toBe(2 + 3);
    const ads = render(createElement(PageSkeleton, { layout: "list", count: 3, navBar: true }));
    expect(ads).toContain("h-14");
    expect(ads).toContain("max-w-3xl");
  });
});
