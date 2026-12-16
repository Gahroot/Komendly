import { describe, expect, it } from "vitest";
import { JobAbortedError } from "../src/jobs/abort";
import { PermanentJobError } from "../src/jobs/context";
import { ProviderUnavailableError } from "../src/providers/errors";
import { classifyFailure, isResourceExhaustion, isTransient } from "../src/runner";

describe("runner transient & overload classification", () => {
  it("treats upstream server overload, rate limits, and 5xx provider errors as transient (not fatal attempts)", () => {
    expect(isTransient(new Error("Our servers are currently overloaded. Please try again later."))).toBe(true);
    expect(isTransient(new Error("Too Many Requests"))).toBe(true);
    expect(isTransient(Object.assign(new Error("upstream"), { statusCode: 429 }))).toBe(true);
    expect(isTransient(Object.assign(new Error("upstream"), { $metadata: { httpStatusCode: 503 } }))).toBe(true);
    expect(isTransient(new Error("Codex Image API (502) after 5 attempts: bad gateway"))).toBe(true);
    expect(isTransient(new Error("wrapper", { cause: new Error("socket hang up") }))).toBe(true);
    expect(isTransient(Object.assign(new Error("rate"), { name: "SlowDown" }))).toBe(true);
  });

  it("never classifies permanent, provider-unavailable, abort, or logic failures as transient", () => {
    expect(isTransient(new PermanentJobError("upstream server error"))).toBe(false);
    expect(isTransient(new ProviderUnavailableError("Codex usage limit"))).toBe(false);
    expect(isTransient(new Error("outer", { cause: new ProviderUnavailableError("usage limit") }))).toBe(false);
    expect(isTransient(new JobAbortedError("stopped"))).toBe(false);
    expect(isTransient(new Error("strategist returned no ads"))).toBe(false);
  });

  it("routes FFmpeg filter-network EAGAIN to overload backoff rather than 5s network transient retry", () => {
    const ffmpegEagain = new Error("ffmpeg exited 1: Failed to inject frame into filter network: Resource temporarily unavailable");
    expect(isResourceExhaustion(ffmpegEagain)).toBe(true);
    expect(classifyFailure(ffmpegEagain)).toBe("overload");
    expect(classifyFailure(new Error("Our servers are currently overloaded. Please try again later."))).toBe("transient");
    expect(classifyFailure(new PermanentJobError("server error"))).toBe("permanent");
    expect(classifyFailure(new ProviderUnavailableError("usage limit"))).toBe("release");
    expect(classifyFailure(new JobAbortedError("sigterm"))).toBe("release");
    expect(classifyFailure(new Error("boom"), true)).toBe("release");
  });
});
