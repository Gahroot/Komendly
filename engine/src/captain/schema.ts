// The JSON schema for Captain's structured step, made strict: every object closed and every property required
// (nullable/optional fields stay present), which is what OpenAI-style strict structured outputs accept.
import { z } from "zod";
import { captainStepOutputSchema } from "../../../src/lib/captain/contracts";

export function strictJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const js = z.toJSONSchema(schema, { io: "output", unrepresentable: "any" }) as Record<string, unknown>;
  const walk = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    const o = node as Record<string, unknown>;
    if (o.type === "object" && o.properties && typeof o.properties === "object") {
      o.additionalProperties = false;
      o.required = Object.keys(o.properties as object);
    }
    delete o.$schema;
    for (const v of Object.values(o)) walk(v);
  };
  walk(js);
  js.$schema = "https://json-schema.org/draft/2020-12/schema";
  return js;
}

let cached: Record<string, unknown> | null = null;
export function captainStepJsonSchema(): Record<string, unknown> {
  cached ??= strictJsonSchema(captainStepOutputSchema);
  return cached;
}
