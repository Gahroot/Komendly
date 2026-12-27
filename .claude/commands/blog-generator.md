# Komendly Blog Post Generator

Create or refresh a blog post that follows the repository's live blog content contract ([`docs/blog-contract.md`](../../docs/blog-contract.md)) and matches the automated `blog-engine/` pipeline.

> Note: Automated drafting, claim checking, PR creation, and merging are owned by `blog-engine/` (see `blog-engine/README.md`). Use this command only when manually drafting or reviewing a post against the same contract.

## 1. Ground facts before writing

- Read `docs/blog-contract.md` for the exact YAML schema and rules.
- Read `src/lib/ads/billing-config.ts` on `main` for current plans, pricing, and offers. Never invent prices, plan names, "unlimited" claims, customer counts, testimonials, ratings, or Komendly performance stats.
- Verify every external statistic or competitor price against a current primary source URL and record `accessed: YYYY-MM-DD`.

## 2. File path and Markdown safety

- Save plain Markdown (GFM tables allowed) to `content/blog/<slug>.md` (no date prefix in the filename; `slug` must equal the filename without extension).
- Keep the body MDX-safe: no raw HTML/JSX, no stray `<` or `{` outside code spans/blocks.
- Do not add footnote definitions or manual CTA blocks to the body; the site renders the Sources list from `sources[]` and injects CTAs itself.

## 3. Required frontmatter (`docs/blog-contract.md`)

```yaml
---
title: "Clear title with primary keyword (<= 65 chars ideal)"
slug: url-friendly-slug
description: "120-160 char meta description with the primary keyword"
date: YYYY-MM-DD               # real publish day (no backdating); unchanged on refreshes
updated: YYYY-MM-DD            # last meaningful update
author: Nolan Grout
type: guide                    # guide | comparison | alternatives | question | listicle | glossary
tags: ["tag one", "tag two"]
published: false               # keep false until approved/merged
status: draft                  # draft | approved
primary_keyword: "primary keyword"
secondary_keywords: ["secondary one", "secondary two"]
answer: "40-70 word direct answer to the title question."
key_takeaways: ["Short bullet", "Short bullet"]
competitors: []                # populate for comparison / alternatives posts
cta: ads                       # ads | motion
faq:
  - q: "Question people ask?"
    a: "Short, self-contained answer.[^1]"
sources:
  - id: 1
    title: "Primary source title"
    publisher: "Publisher"
    url: "https://..."
    accessed: YYYY-MM-DD
claims:
  - text: "Specific factual claim from the post."
    source: 1
---
```

## 4. Structure & style

- Cite sources inline with `[^n]` matching `sources[].id` across `body`, `answer`, `key_takeaways`, and `faq[].a`.
- Direct, conversational, practical prose: short paragraphs, real examples, tables/steps where useful, zero filler.
- Product scope covers Komendly Website2ads + Ozzy Studio (primary) and AI video testimonials (`/testimonials`, secondary).
- Internal links: `/blog/<slug>`, `/pricing`, `/` (never hardcode `| Komendly` in titles; the root template appends it).

## 5. Verify before finishing

- Validate against `blog-engine/` checks (`npm test --prefix blog-engine` if modifying contract code or fixtures).
- Confirm `slug` matches the filename, `date`/`updated` follow the no-backdating rule, every `[^n]` maps to a `sources[].id`, and no raw HTML/JSX appears outside code fences.
