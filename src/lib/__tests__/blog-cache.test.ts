import { describe, expect, it } from "vitest";
import {
  getAllTags,
  getBlogPost,
  getBlogPosts,
  getBlogPostsByTag,
  getBlogSlugs,
  getPopularTags,
  getPostsByAuthor,
  getTagName,
  tagSlug,
} from "../blog";

describe("blog cache & index consistency", () => {
  it("returns fresh shallow copies so caller array mutations cannot corrupt cached results", () => {
    const firstPosts = getBlogPosts();
    const firstCount = firstPosts.length;
    expect(firstCount).toBeGreaterThan(0);

    firstPosts.pop();
    firstPosts.length = 0;

    const secondPosts = getBlogPosts();
    expect(secondPosts).toHaveLength(firstCount);
    expect(getBlogSlugs()).toHaveLength(firstCount);

    const tags = getAllTags();
    const tagCount = tags.length;
    expect(tagCount).toBeGreaterThan(0);
    tags.push("mutated-tag-should-not-stick");
    expect(getAllTags()).toHaveLength(tagCount);

    const sampleTag = getAllTags()[0]!;
    const tagged = getBlogPostsByTag(tagSlug(sampleTag));
    const taggedCount = tagged.length;
    expect(taggedCount).toBeGreaterThan(0);
    tagged.length = 0;
    expect(getBlogPostsByTag(tagSlug(sampleTag))).toHaveLength(taggedCount);
  });

  it("keeps tag lookups, popular tags, author filtering, and full post reads consistent", () => {
    const posts = getBlogPosts();
    const first = posts[0]!;
    const full = getBlogPost(first.slug);
    expect(full?.slug).toBe(first.slug);
    expect(full?.content.length).toBeGreaterThan(0);

    const popular = getPopularTags(2, 8);
    expect(popular.every((t) => t.count >= 2)).toBe(true);
    for (const p of popular) {
      expect(getBlogPostsByTag(tagSlug(p.tag))).toHaveLength(p.count);
      expect(getTagName(tagSlug(p.tag))).toBe(p.tag);
    }

    const byAuthor = getPostsByAuthor(first.authorSlug);
    expect(byAuthor.some((p) => p.slug === first.slug)).toBe(true);
  });
});
