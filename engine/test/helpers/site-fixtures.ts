// A tiny fake website, a fake AI that answers the four extract questions from canned data, and an in-memory storage.
// Shared by the extract and brand_refresh job tests: no network, no browser, no database, no real AI.
import os from "node:os";
import sharp from "sharp";
import type { CrawlResult } from "../../src/jobs/extract/crawl";
import type { JobContext } from "../../src/jobs/context";
import type { ClaimedJob } from "../../src/queue/queue";

export const SITE = "https://brightsmile.com/";

/** What the fake website says (the quotes the fake AI cites are copied from here, so grounding keeps them). */
export const PAGE_TEXT = [
  "Bright Smile Dental. Family dentist in Austin.",
  "Same-day crowns, so you are not back in the chair next week.",
  "Open Saturdays and evenings until 7pm.",
  "Tired of waiting weeks for an appointment? Book online in two minutes.",
  "Free first check-up for new patients.",
].join("\n");

export interface Reading {
  strategy: { brandName: string; audience: string; mainOffer: string; pains: Array<{ text: string; sourceUrl: string; quote: string }>; landingPage: string; suggestedGoal: string; voice: string; colors: Array<{ hex: string; role: string }> };
  proof: Array<{ text: string; sourceUrl: string; quote: string; kind: string }>;
  facts: Array<{ claim: string; sourceUrl: string; quote: string }>;
}

export const reading = (over: Partial<Reading> = {}): Reading => ({
  strategy: {
    brandName: "Bright Smile Dental",
    audience: "Families in Austin who want a dentist with fast appointments",
    mainOffer: "Same-day crowns and a free first check-up",
    pains: [{ text: "Waiting weeks for an appointment", sourceUrl: SITE, quote: "Tired of waiting weeks for an appointment?" }],
    landingPage: SITE,
    suggestedGoal: "leads",
    voice: "Warm and plain-spoken",
    colors: [{ hex: "#0a7d6e", role: "primary" }],
  },
  proof: [],
  facts: [
    { claim: "Same-day crowns", sourceUrl: SITE, quote: "Same-day crowns, so you are not back in the chair next week." },
    { claim: "Open Saturdays", sourceUrl: SITE, quote: "Open Saturdays and evenings until 7pm." },
    { claim: "Free first check-up for new patients", sourceUrl: SITE, quote: "Free first check-up for new patients." },
  ],
  ...over,
});

export async function logoPng(rgb: { r: number; g: number; b: number } = { r: 10, g: 125, b: 110 }): Promise<Buffer> {
  return sharp({ create: { width: 64, height: 32, channels: 3, background: rgb } }).png().toBuffer();
}

export function crawlOf(over: Partial<CrawlResult> = {}): CrawlResult {
  return {
    finalUrl: SITE,
    pages: [{ url: SITE, title: "Bright Smile Dental", description: "", og: {}, text: PAGE_TEXT }],
    colors: [{ hex: "#0a7d6e", weight: 5, where: "button" }],
    fonts: [],
    logo: null,
    images: [],
    ...over,
  };
}

/** The AI, answering by which of the four questions it was asked. `calls` = how many times it was asked. */
export function fakeProvider(r: Reading) {
  const state = { calls: 0 };
  const provider = {
    name: "codex" as const,
    health: async () => ({ ok: true }),
    image: async () => {
      throw new Error("no images in this test");
    },
    text: async (req: { system: string }) => {
      state.calls++;
      const json = req.system.startsWith("You extract ad raw material")
        ? r.strategy
        : req.system.startsWith("You list ALL social proof")
          ? { proof: r.proof }
          : req.system.startsWith("You list claims an ad could safely make")
            ? { facts: r.facts }
            : { images: [] };
      return { text: JSON.stringify(json), json, usage: { costMicros: 5, latencyMs: 1 } };
    },
  };
  return { provider, state };
}

export function memStorage() {
  const objects = new Map<string, { body: Buffer; type: string }>();
  const store = {
    put: async (key: string, body: Buffer, type: string) => void objects.set(key, { body, type }),
    get: async (key: string) => {
      const o = objects.get(key);
      if (!o) throw Object.assign(new Error("missing"), { name: "NoSuchKey" });
      return o.body;
    },
    presignGet: async () => "",
    deleteRunObjects: async () => 0,
    ping: async () => undefined,
  };
  return { objects, store };
}

/** A database that only knows the models a test hands it; touching any other model is recorded in `touched` and throws. */
export function strictDb<T extends Record<string, unknown>>(models: T): { db: T; touched: string[] } {
  const touched: string[] = [];
  const db = new Proxy(models, {
    get(target, prop) {
      if (typeof prop === "string" && !(prop in target)) {
        touched.push(prop);
        return new Proxy({}, { get: () => () => Promise.reject(new Error(`unexpected database use: ${prop}`)) });
      }
      return (target as Record<string | symbol, unknown>)[prop];
    },
  });
  return { db, touched };
}

export function ctxOf(o: { db: unknown; storage: unknown; provider: unknown; job: Partial<Omit<ClaimedJob, "type">> & { type: string; payload: Record<string, unknown> } }): JobContext {
  const job: ClaimedJob = { id: "j1", runId: null, adId: null, workspaceId: null, attempts: 1, maxAttempts: 2, ...o.job } as unknown as ClaimedJob;
  return { db: o.db, storage: o.storage, provider: o.provider, job, signal: new AbortController().signal, usage: [], now: () => new Date("2026-12-01T12:00:00Z"), config: { scratchDir: os.tmpdir(), assetTtlDays: 35, workerId: "w" }, shared: { renderBrowser: async () => { throw new Error("no browser in tests"); } } } as unknown as JobContext;
}
