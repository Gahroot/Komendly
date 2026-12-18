import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { DEFAULT_PRICES } from "../src/providers/cost";
import { Limiter } from "../src/providers/limiter";
import { jsonInstruction, parseModelJson, tryParseModelJson } from "../src/providers/json";
import { HybridProvider, MimoTextProvider } from "../src/providers/mimo";
import { OpenAIProvider } from "../src/providers/openai";
import { structured } from "../src/providers/structured";
import type { AIProvider, TextRequest } from "../src/providers/types";

const usage = { costMicros: 5, latencyMs: 1 };
const origFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = origFetch;
});

describe("parseModelJson / tryParseModelJson", () => {
  it("extracts balanced JSON despite leading/trailing prose brackets and trailing commas", () => {
    const raw = `[note before] {"score": 70, "tags": ["a", "b",], "msg": "keep [1] and ,}"} [after]`;
    expect(parseModelJson(raw)).toEqual({ score: 70, tags: ["a", "b"], msg: "keep [1] and ,}" });
  });

  it("returns concrete syntax error via tryParseModelJson on unquoted number word like sixty", () => {
    const res = tryParseModelJson(`{"ok": true, "score": sixty}`);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.length).toBeGreaterThan(0);
    expect(() => parseModelJson(`{"score": sixty}`)).toThrow(SyntaxError);
  });

  it("mentions numeric digits not words in jsonInstruction", () => {
    expect(jsonInstruction({ type: "object" })).toContain("digits");
  });
});

describe("structured() repair on malformed JSON (e.g. score: sixty)", () => {
  it("OpenAIProvider returns undefined json instead of throwing SyntaxError so structured() repairs on attempt 2", async () => {
    const prompts: string[] = [];
    const answers = [
      `{"ok":true,"score": sixty}`,
      `{"ok":true,"score": 60}`,
    ];
    globalThis.fetch = (async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { input?: Array<{ content?: Array<{ text?: string }> }> };
      prompts.push(body.input?.[0]?.content?.[0]?.text ?? "");
      const reply = answers.shift()!;
      return new Response(
        JSON.stringify({
          output: [{ type: "message", content: [{ type: "output_text", text: reply }] }],
          usage: { input_tokens: 10, output_tokens: 5 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;

    const p = new OpenAIProvider({
      apiKey: "test-key",
      textModel: "gpt-6.2-sol",
      imageModel: "gpt-image-2",
      prices: DEFAULT_PRICES,
      limiter: new Limiter({ maxConcurrent: 4, maxPerWindow: 100, windowMs: 60_000 }),
    });
    const meters: typeof usage[] = [];
    const Schema = z.object({ ok: z.boolean(), score: z.number() });
    const out = await structured(p, Schema, { system: "s", prompt: "grade site" }, meters);
    expect(out).toEqual({ ok: true, score: 60 });
    expect(meters).toHaveLength(2);
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain("not valid JSON");
    expect(prompts[1]).toContain("sixty");
  });

  it("HybridProvider keeps structured() schema repair on MiMo before burning Codex fallback", async () => {
    const mimoReqs: TextRequest[] = [];
    const codexReqs: TextRequest[] = [];
    const mimoMock = {
      model: "mimo-v2.6-pro",
      text: async (req: TextRequest) => {
        mimoReqs.push(req);
        if (mimoReqs.length === 1) return { text: `{"score": sixty}`, json: undefined, usage };
        return { text: `{"score": 60}`, json: { score: 60 }, usage };
      },
    } as unknown as MimoTextProvider;
    const codexMock: AIProvider = {
      name: "codex",
      text: async (req) => {
        codexReqs.push(req);
        return { text: `{"score": 60}`, json: { score: 60 }, usage };
      },
      image: async () => {
        throw new Error("unused");
      },
      health: async () => ({ ok: true }),
    };

    const h = new HybridProvider(mimoMock, codexMock);
    const meters: typeof usage[] = [];
    const out = await structured(h, z.object({ score: z.number() }), { system: "", prompt: "score it" }, meters);
    expect(out).toEqual({ score: 60 });
    expect(h.fallbacks).toBe(0);
    expect(mimoReqs).toHaveLength(2);
    expect(codexReqs).toHaveLength(0);
    expect(meters).toHaveLength(2);
  });

  it("direct HybridProvider.text({ jsonSchema }) still falls back to Codex when MiMo returns invalid JSON", async () => {
    const mimoMock = {
      model: "mimo-v2.6-pro",
      text: async () => ({ text: `{"score": sixty}`, json: undefined, usage }),
    } as unknown as MimoTextProvider;
    const codexMock: AIProvider = {
      name: "codex",
      text: async () => ({ text: `{"score": 60}`, json: { score: 60 }, usage }),
      image: async () => {
        throw new Error("unused");
      },
      health: async () => ({ ok: true }),
    };

    const h = new HybridProvider(mimoMock, codexMock);
    const res = await h.text({ system: "", prompt: "score", jsonSchema: { type: "object" } });
    expect(res.json).toEqual({ score: 60 });
    expect(h.fallbacks).toBe(1);
  });
});
