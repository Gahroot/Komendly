import { mkdtemp, readFile, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AGENT_SETTINGS, writeAgentSettings } from "../src/modules/ezmotion/agent-settings";

describe("agent child settings (EZ Coder 5.42+ memory gate)", () => {
  it("turns the local memory gate off in the per-run HOME, next to auth.json", async () => {
    const home = await mkdtemp(join(tmpdir(), "as-"));
    const file = await writeAgentSettings(home);
    expect(file).toBe(join(home, ".ezcoder", "settings.json"));
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual({ localMemoryGate: false });
    expect(AGENT_SETTINGS.localMemoryGate).toBe(false);
  });
  it("keeps other keys, overrides the gate, and tolerates a broken file (twice is fine)", async () => {
    const home = await mkdtemp(join(tmpdir(), "as-"));
    await mkdir(join(home, ".ezcoder"), { recursive: true });
    await writeFile(join(home, ".ezcoder", "settings.json"), JSON.stringify({ localMemoryGate: true, packageCooldownDays: 2 }));
    const file = await writeAgentSettings(home);
    await writeAgentSettings(home);
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual({ localMemoryGate: false, packageCooldownDays: 2 });
    await writeFile(file, "{not json");
    await writeAgentSettings(home);
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual({ localMemoryGate: false });
  });
});
