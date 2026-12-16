import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const script = path.resolve(import.meta.dirname, "../scripts/ffmpeg-capped.sh");
const hasRealFfmpeg = (() => {
  try {
    execFileSync("/usr/bin/ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

function runEchoWrapper(args: string[], env: Record<string, string> = {}): string[] {
  const dir = mkdtempSync(path.join(os.tmpdir(), "ffcap-"));
  try {
    const stub = path.join(dir, "echo-args.sh");
    writeFileSync(stub, '#!/bin/sh\nprintf "%s\\n" "$@"\n', { mode: 0o755 });
    const r = spawnSync("/bin/sh", [script, ...args], {
      env: { ...process.env, FFMPEG_REAL: stub, ...env },
      encoding: "utf8",
    });
    expect(r.status).toBe(0);
    return r.stdout.split("\n").filter(Boolean);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("ffmpeg-capped.sh multi-input & filtergraph capping", () => {
  it("caps every -i input decoder and sets -filter_threads / -filter_complex_threads for multi-input xfade pipelines", () => {
    const out = runEchoWrapper([
      "-y",
      "-loop", "1", "-t", "2", "-i", "s0.png",
      "-loop", "1", "-t", "3", "-i", "s1.png",
      "-loop", "1", "-t", "2", "-i", "s2.png",
      "-loop", "1", "-t", "2", "-i", "s3.png",
      "-loop", "1", "-t", "2", "-i", "s4.png",
      "-filter_complex", "[0:v][1:v]xfade=duration=0.4:offset=1.6[v]",
      "-map", "[v]", "-c:v", "libx264", "out.mp4",
    ]);

    expect(out).not.toContain("-filter_threads");
    expect(out).toContain("-filter_complex_threads");
    expect(out[out.indexOf("-filter_complex_threads") + 1]).toBe("2");

    // Every -i input must have a -threads 4 in its per-input option segment (before that -i and after the prior -i).
    const inputIndices = out.flatMap((v, idx) => (v === "-i" ? [idx] : []));
    expect(inputIndices).toHaveLength(5);
    let prevInputArgEnd = 0;
    for (const iIdx of inputIndices) {
      const segment = out.slice(prevInputArgEnd, iIdx);
      const tPos = segment.lastIndexOf("-threads");
      expect(tPos).toBeGreaterThanOrEqual(0);
      expect(segment[tPos + 1]).toBe("4");
      prevInputArgEnd = iIdx + 2;
    }

    // Final output also keeps -threads 4 right before out.mp4.
    expect(out.slice(-3)).toEqual(["-threads", "4", "out.mp4"]);
  });

  it("caps -filter_threads on -vf/-af pipelines and preserves caller's existing -filter_threads", () => {
    const vfOut = runEchoWrapper(["-y", "-i", "in.mp4", "-vf", "scale=720:-2", "out.mp4"]);
    expect(vfOut).toContain("-filter_threads");
    expect(vfOut[vfOut.indexOf("-filter_threads") + 1]).toBe("2");

    const out = runEchoWrapper([
      "-hide_banner", "-nostdin", "-filter_threads", "1",
      "-i", "a.mp4", "-i", "b.mp4",
      "-filter_complex", "[0:v][1:v]overlay[v]", "-map", "[v]", "out.mp4",
    ]);
    const ftCount = out.filter((x) => x === "-filter_threads").length;
    expect(ftCount).toBe(1);
    expect(out[out.indexOf("-filter_threads") + 1]).toBe("1");
    expect(out).toContain("-filter_complex_threads");
  });

  it("passes informational invocations untouched", () => {
    expect(runEchoWrapper(["-i", "probe.mp4"])).toEqual(["-i", "probe.mp4"]);
    expect(runEchoWrapper(["-v", "error", "-version"])).toEqual(["-v", "error", "-version"]);
  });
});

describe.skipIf(!hasRealFfmpeg)("ffmpeg-capped.sh real /usr/bin/ffmpeg execution", () => {
  it("renders a 5-PNG review_quote_video-shaped command with bounded threads and valid mp4", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "ffreal-"));
    try {
      const pngs: string[] = [];
      for (let i = 0; i < 5; i++) {
        const p = path.join(dir, `s${i}.png`);
        execFileSync("/usr/bin/ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=navy:s=360x640:d=0.1", "-frames:v", "1", p]);
        pngs.push(p);
      }
      const out = path.join(dir, "quote.mp4");
      const fc =
        "[0:v]fps=24,format=yuv420p[v0];" +
        "[1:v]fps=24,format=yuv420p[v1];" +
        "[2:v]fps=24,format=yuv420p[v2];" +
        "[3:v]fps=24,format=yuv420p[v3];" +
        "[4:v]fps=24,format=yuv420p[v4];" +
        "[v0][v1]xfade=transition=fade:duration=0.2:offset=0.4[x1];" +
        "[x1][v2]xfade=transition=fade:duration=0.2:offset=0.8[x2];" +
        "[x2][v3]xfade=transition=fade:duration=0.2:offset=1.2[x3];" +
        "[x3][v4]xfade=transition=fade:duration=0.2:offset=1.6,scale=360:-2[vout]";

      const r = spawnSync("/bin/sh", [
        script,
        "-y", "-v", "error",
        ...pngs.flatMap((p) => ["-loop", "1", "-t", "0.6", "-i", p]),
        "-filter_complex", fc,
        "-map", "[vout]", "-c:v", "libx264", "-preset", "veryfast", "-crf", "28", "-pix_fmt", "yuv420p", "-movflags", "+faststart", out,
      ], { encoding: "utf8", env: { ...process.env, FFMPEG_THREADS: "2", FFMPEG_FILTER_THREADS: "2" } });
      expect(r.status).toBe(0);
      expect(statSync(out).size).toBeGreaterThan(2_000);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it("reads Dockerfile tini subreaper configuration", () => {
    const docker = readFileSync(path.resolve(import.meta.dirname, "../Dockerfile"), "utf8");
    expect(docker).toMatch(/ENTRYPOINT \["\/usr\/bin\/tini", "-s", "-g", "--"\]/);
  });
});
