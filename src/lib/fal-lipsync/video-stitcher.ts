/**
 * Video Stitcher Service
 * Downloads video clips, stitches them with FFmpeg, uploads result to FAL storage
 *
 * Uses the reliable concat demuxer approach (file list) instead of complex
 * xfade filters which are prone to timing issues.
 */

import { spawn } from "child_process";
import { lookup } from "node:dns/promises";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { Transform } from "stream";
import { fal } from "@fal-ai/client";
import { logger } from "@/lib/logger";
import { assertPublicHttpsUrl } from "@/lib/ops/security/url-guard";
import { configureFalClient } from "./sadtalker";
import { removeSilenceFromClips } from "./silence-remover";
import type { AspectRatio } from "./video-editor/types";

const MAX_VIDEO_BYTES = 200 * 1024 * 1024;
const MAX_STDERR_CHARS = 8_192;
const FFMPEG_TIMEOUT_MS = 180_000;
const resolveIps = async (host: string) => (await lookup(host, { all: true })).map((a) => a.address);

// ============================================================================
// Types
// ============================================================================

export interface StitchInput {
  /** Array of video URLs to stitch together */
  videoUrls: string[];
  /** Array of clip durations in seconds (must match videoUrls length) */
  clipDurations?: number[];
  /** Output aspect ratio */
  aspectRatio?: AspectRatio;
}

export interface StitchResult {
  success: boolean;
  finalVideoUrl?: string;
  duration?: number;
  error?: string;
}

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Create a temporary directory for video processing
 */
function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "fal-stitch-"));
}

/**
 * Clean up temporary directory
 */
function cleanupTempDir(tempDir: string): void {
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch (error) {
    logger.warn({ tempDir, error }, "Failed to cleanup temp directory");
  }
}

/**
 * Download a video file from URL to local path (SSRF-guarded, byte-capped)
 */
async function downloadVideo(url: string, outputPath: string): Promise<void> {
  logger.debug({ url: url.substring(0, 50) + "...", outputPath }, "Downloading video");

  let current = url;
  let response: Response | null = null;
  for (let hop = 0; hop <= 3; hop++) {
    const safeUrl = await assertPublicHttpsUrl(current, resolveIps);
    const res = await fetch(safeUrl.toString(), { redirect: "manual", signal: AbortSignal.timeout(60_000) });
    if (res.status >= 300 && res.status < 400) {
      void res.body?.cancel?.().catch(() => undefined);
      const loc = res.headers.get("location");
      if (!loc || hop === 3) throw new Error("Too many or invalid video redirects");
      current = new URL(loc, safeUrl).toString();
      continue;
    }
    response = res;
    break;
  }
  if (!response) throw new Error("Failed to download video: no response");
  if (!response.ok) {
    void response.body?.cancel?.().catch(() => undefined);
    throw new Error(`Failed to download video: ${response.status} ${response.statusText}`);
  }
  if (!response.body) {
    throw new Error("Failed to download video: empty response body");
  }
  const contentLength = Number(response.headers.get("content-length") ?? 0);
  if (contentLength > MAX_VIDEO_BYTES) {
    void response.body.cancel?.().catch(() => undefined);
    throw new Error("Failed to download video: exceeds max size");
  }

  let received = 0;
  const limiter = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      received += chunk.length;
      if (received > MAX_VIDEO_BYTES) {
        cb(new Error("Failed to download video: exceeds max size"));
        return;
      }
      cb(null, chunk);
    },
  });

  const { pipeline } = await import("stream/promises");
  const { Readable } = await import("stream");
  await pipeline(Readable.fromWeb(response.body as import("stream/web").ReadableStream), limiter, fs.createWriteStream(outputPath));

  logger.debug({ outputPath }, "Video downloaded successfully");
}

/**
 * Upload video file to FAL storage
 */
async function uploadVideoToFal(filePath: string): Promise<string> {
  configureFalClient(process.env.FAL_API_KEY);

  const fileBuffer = fs.readFileSync(filePath);
  const uint8Array = new Uint8Array(fileBuffer);
  const blob = new Blob([uint8Array], { type: "video/mp4" });

  const videoUrl = await fal.storage.upload(blob);
  logger.info({ videoUrl: videoUrl.substring(0, 50) + "..." }, "Video uploaded to FAL storage");

  return videoUrl;
}

/**
 * Execute FFmpeg command and wait for completion
 */
async function executeFFmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    logger.debug({ command: `ffmpeg ${args.slice(0, 10).join(" ")}...` }, "Executing FFmpeg");

    const ffmpeg = spawn("ffmpeg", args, {
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stderr = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      ffmpeg.kill("SIGKILL");
      reject(new Error("FFmpeg timed out"));
    }, FFMPEG_TIMEOUT_MS);
    timer.unref();

    ffmpeg.stderr?.on("data", (data: Buffer) => {
      const next = stderr + data.toString();
      stderr = next.length > MAX_STDERR_CHARS ? next.slice(-MAX_STDERR_CHARS) : next;
    });

    ffmpeg.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`FFmpeg spawn error: ${err.message}`));
    });

    ffmpeg.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) {
        logger.debug("FFmpeg completed successfully");
        resolve();
      } else {
        logger.error({ code, stderr: stderr.slice(-500) }, "FFmpeg failed");
        reject(new Error(`FFmpeg exited with code ${code}: ${stderr.slice(-200)}`));
      }
    });
  });
}

/**
 * Check if FFmpeg is available
 */
async function checkFFmpegAvailable(): Promise<boolean> {
  return new Promise((resolve) => {
    const ffmpeg = spawn("ffmpeg", ["-version"], { stdio: "ignore" });
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      ffmpeg.kill("SIGKILL");
      resolve(false);
    }, 5_000);
    timer.unref();
    ffmpeg.on("error", () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(false);
    });
    ffmpeg.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(code === 0);
    });
  });
}

// ============================================================================
// Main Stitching Function
// ============================================================================

/**
 * Get resolution dimensions for aspect ratio
 */
function getResolutionForAspect(aspectRatio: AspectRatio): { width: number; height: number } {
  switch (aspectRatio) {
    case "9:16":
      return { width: 720, height: 1280 };
    case "16:9":
      return { width: 1280, height: 720 };
    case "1:1":
      return { width: 720, height: 720 };
    case "4:5":
      return { width: 720, height: 900 };
    default:
      return { width: 720, height: 1280 };
  }
}

/**
 * Stitch multiple video clips into a single video
 *
 * Uses the reliable concat demuxer approach:
 * 1. Download all clips to temp directory
 * 2. Write a file list for FFmpeg concat demuxer
 * 3. Re-encode with consistent settings for seamless playback
 * 4. Upload result to FAL storage
 * 5. Cleanup temp files
 */
export async function stitchVideos(input: StitchInput): Promise<StitchResult> {
  const { videoUrls, clipDurations, aspectRatio = "9:16" } = input;

  if (videoUrls.length === 0) {
    return { success: false, error: "No video URLs provided" };
  }

  // If only one video, just return it directly
  if (videoUrls.length === 1) {
    return {
      success: true,
      finalVideoUrl: videoUrls[0],
      duration: clipDurations?.[0],
    };
  }

  // Check FFmpeg availability
  const ffmpegAvailable = await checkFFmpegAvailable();
  if (!ffmpegAvailable) {
    logger.warn("FFmpeg not available, returning first clip as fallback");
    return {
      success: true,
      finalVideoUrl: videoUrls[0],
    };
  }

  const tempDir = createTempDir();
  const localPaths: string[] = [];

  try {
    logger.info(
      { clipCount: videoUrls.length, tempDir, aspectRatio },
      "Starting video stitching with concat demuxer"
    );

    // Step 1: Download all video clips
    for (let i = 0; i < videoUrls.length; i++) {
      const localPath = path.join(tempDir, `clip-${i}.mp4`);
      await downloadVideo(videoUrls[i], localPath);
      localPaths.push(localPath);
    }

    // Step 2: Trim clips to speech boundaries (removes dead air at start/end)
    // Uses silencedetect to find where speech actually ends, even with background noise
    // -20dB threshold catches the background noise/silence after speech ends
    logger.info({ clipCount: localPaths.length }, "Trimming clips to speech boundaries");
    const { processedPaths, totalSilenceRemoved } = await removeSilenceFromClips(
      localPaths,
      tempDir,
      { startThreshold: -20, stopThreshold: -20, minSilenceDuration: 0.3, endBuffer: 0.15 }
    );
    logger.info(
      { totalSilenceRemoved: totalSilenceRemoved.toFixed(2) },
      "Silence removal completed"
    );

    // Step 3: Write file list for concat demuxer (using processed paths)
    const fileListPath = path.join(tempDir, "filelist.txt");
    const fileListContent = processedPaths
      .map((p) => `file '${p.replace(/'/g, "'\\''")}'`)
      .join("\n");
    fs.writeFileSync(fileListPath, fileListContent, "utf8");

    logger.debug({ fileListPath, clipCount: processedPaths.length }, "Created concat file list");

    // Step 4: Generate output path and build FFmpeg command
    const outputPath = path.join(tempDir, "output.mp4");
    const { width, height } = getResolutionForAspect(aspectRatio);

    // Use concat demuxer with re-encoding for consistent output
    // This ensures all clips are properly combined regardless of slight codec differences
    const ffmpegArgs = [
      "-y", // Overwrite output
      "-f", "concat", // Use concat demuxer
      "-safe", "0", // Allow absolute paths
      "-i", fileListPath, // Input file list
      // Video settings - re-encode for consistency
      "-vf", `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black,fps=30`,
      "-c:v", "libx264",
      "-preset", "medium",
      "-profile:v", "high",
      "-pix_fmt", "yuv420p",
      "-crf", "20",
      // Audio settings
      "-c:a", "aac",
      "-b:a", "192k",
      "-ar", "44100",
      // Output optimization
      "-movflags", "+faststart",
      outputPath,
    ];

    logger.debug({ command: `ffmpeg ${ffmpegArgs.slice(0, 15).join(" ")}...` }, "Running FFmpeg concat");

    await executeFFmpeg(ffmpegArgs);

    // Verify output exists
    if (!fs.existsSync(outputPath)) {
      throw new Error("FFmpeg did not produce output file");
    }

    const stats = fs.statSync(outputPath);
    logger.info({ outputSize: stats.size }, "FFmpeg produced output file");

    // Step 5: Upload to FAL storage
    const finalVideoUrl = await uploadVideoToFal(outputPath);

    // Calculate total duration from clips
    const totalDuration = clipDurations
      ? clipDurations.reduce((sum, d) => sum + d, 0)
      : videoUrls.length * 8; // Estimate 8s per clip if unknown

    logger.info(
      { finalVideoUrl: finalVideoUrl.substring(0, 50) + "...", clipCount: videoUrls.length, totalDuration },
      "Video stitching completed successfully"
    );

    return {
      success: true,
      finalVideoUrl,
      duration: totalDuration,
    };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : "Unknown error";
    logger.error({ error: errorMessage, tempDir }, "Video stitching failed");

    return {
      success: false,
      error: errorMessage,
    };
  } finally {
    // Cleanup temp directory
    cleanupTempDir(tempDir);
  }
}

/**
 * Simple concatenation (convenience wrapper)
 */
export async function simpleConcatVideos(videoUrls: string[]): Promise<StitchResult> {
  return stitchVideos({ videoUrls });
}
