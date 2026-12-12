// The ffmpeg thread cap wraps every `ffmpeg` in the engine image (PATH + HYPERFRAMES_FFMPEG_PATH): it must never turn a
// valid command into an invalid one (12 Dec: `ffmpeg -hide_banner -i in.mp4` became `-i -threads 4 in.mp4`).
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const script = join(__dirname, "..", "scripts", "ffmpeg-capped.sh");
const dir = mkdtempSync(join(tmpdir(), "ffcap-"));
const echo = join(dir, "echo-args");
writeFileSync(echo, '#!/bin/sh\nfor a do printf "%s\\n" "$a"; done\n');
chmodSync(echo, 0o755);
const run = (...args: string[]) => execFileSync("sh", [script, ...args], { env: { ...process.env, FFMPEG_REAL: echo, FFMPEG_THREADS: "4" } }).toString().trim().split("\n").join(" ");

describe("ffmpeg-capped.sh", () => {
  it("caps the first input and the output file", () => {
    expect(run("-y", "-i", "a.mp4", "-c:v", "libx264", "out.mp4")).toBe("-threads 4 -y -i a.mp4 -c:v libx264 -threads 4 out.mp4");
    expect(run("-i", "a.mp4", "-y", "out.mp4")).toBe("-threads 4 -i a.mp4 -y -threads 4 out.mp4");
    expect(run("-i", "a.mp4", "-f", "null", "-")).toBe("-threads 4 -i a.mp4 -f null -threads 4 -");
  });
  it("never puts the cap in front of an option's value", () => {
    expect(run("-hide_banner", "-i", "in.mp4")).toBe("-threads 4 -hide_banner -i in.mp4");
    expect(run("-i", "in.mp4", "-loglevel", "error")).toBe("-threads 4 -i in.mp4 -loglevel error");
  });
  it("leaves a command that sets its own threads alone, and short commands", () => {
    expect(run("-threads", "2", "-i", "f", "-threads", "1", "-f", "image2pipe", "pipe:1")).toBe("-threads 2 -i f -threads 1 -f image2pipe pipe:1");
    expect(run("-hide_banner", "-encoders")).toBe("-hide_banner -encoders");
  });
});
