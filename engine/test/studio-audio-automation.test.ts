import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { repairAudioAutomation, repairAutomation } from "../src/studio/missing-audio";

const GOOD = '{"version":1,"lanes":[{"target":"volume","points":[{"t":0,"v":0.16},{"t":9,"v":0.55}]}]}';

describe("audio volume lanes", () => {
  it("repairs trailing commas and a lane cut off mid-way", () => {
    expect(repairAutomation('{"version":1,"lanes":[{"target":"volume","points":[{"t":0,"v":0.2},{"t":9,"v":0.5},]}]}')).toMatchObject({ version: 1 });
    expect(repairAutomation('{"version":1,"lanes":[{"target":"volume","points":[{"t":0,"v":0.2},{"t":9,"v":0.5}')).toMatchObject({ version: 1 });
    expect(repairAutomation("not json at all")).toBeNull();
  });
  it("leaves valid lanes alone, fixes broken ones, drops hopeless ones", async () => {
    const dir = await mkdtemp(join(tmpdir(), "auto-"));
    const ok = `<audio id="music" src="a.mp3" data-start="0" data-automation='${GOOD}'></audio>`;
    await writeFile(join(dir, "index.html"), ok);
    expect(await repairAudioAutomation(dir)).toBe(0);
    await writeFile(join(dir, "index.html"), `<audio id="music" src="a.mp3" data-automation='{"version":1,"lanes":[{"target":"volume","points":[{"t":0,"v":0.2},{"t":9 "v":0.5}]}]}'></audio>`);
    expect(await repairAudioAutomation(dir)).toBe(1);
    expect(await readFile(join(dir, "index.html"), "utf8")).not.toContain("data-automation");
    await writeFile(join(dir, "index.html"), `<audio id="music" src="a.mp3" data-automation='{"version":1,"lanes":[{"target":"volume","points":[{"t":0,"v":0.2},]}]}'></audio>`);
    expect(await repairAudioAutomation(dir)).toBe(1);
    expect(JSON.parse((await readFile(join(dir, "index.html"), "utf8")).match(/data-automation='([^']*)'/)![1]!).lanes).toHaveLength(1);
  });
});
