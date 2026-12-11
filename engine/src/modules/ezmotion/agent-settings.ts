import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * Settings for the EZ Coder (@prestyj/cli) child that runs the Motion / Studio agent. It runs in a per-run HOME, so this
 * file is `<home>/.ezcoder/settings.json`, next to auth.json.
 *
 * localMemoryGate: since EZ Coder 5.42.0 the agent's bash tool waits (up to ~10 min, then refuses the command) while
 * os.freemem() is under max(2 GB, min(6 GB, 15%)). That is meant for a developer laptop. In our container freemem
 * reports the whole Railway host, so the gate could stall or refuse a render for no reason of ours. The engine already
 * limits concurrency itself, so the gate is off. Older versions ignore the key (their settings schema drops unknown keys).
 */
export const AGENT_SETTINGS = { localMemoryGate: false } as const;

/** Writes AGENT_SETTINGS into the run's HOME, keeping any other keys already there. Returns the file path. */
export async function writeAgentSettings(home: string, ephemeralReferenceEvidence = false): Promise<string> {
  const dir = join(home, ".ezcoder");
  const file = join(dir, "settings.json");
  await mkdir(dir, { recursive: true });
  let existing: Record<string, unknown> = {};
  try {
    const raw: unknown = JSON.parse(await readFile(file, "utf8"));
    if (raw && typeof raw === "object" && !Array.isArray(raw)) existing = raw as Record<string, unknown>;
  } catch {
    // missing or unreadable: start from the engine's settings only
  }
  await writeFile(file, `${JSON.stringify({ ...existing, ...AGENT_SETTINGS, ...(ephemeralReferenceEvidence ? { autoCompact: false } : {}) }, null, 2)}\n`, { mode: 0o600 });
  return file;
}
