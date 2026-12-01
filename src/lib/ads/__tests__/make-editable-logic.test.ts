import { describe, expect, it } from "vitest";
import { CONVERT_ERROR_TEXT, convertFail, convertOk } from "../convert-contract";
import { CARD_COPY, POLL_GIVE_UP_MS, POLL_INTERVAL_MS, POLL_MAX_MS, SLOW_POLL_MS, buttonDisabled, pollDelay, pollStep, progressText, runningJobId, startError } from "../make-editable-logic";

describe("copy", () => {
  it("says what the brief says, in everyday words", () => {
    expect(CARD_COPY.title).toBe("Make this ad editable");
    expect(CARD_COPY.button).toBe("Make it editable");
    expect(CARD_COPY.blurb).toBe("Ozzy will clean the words off this picture and put them back as text you can change. Takes about a minute. You can undo it.");
    expect(CARD_COPY.working).toBe("Ozzy is working on it...");
    expect(CARD_COPY.slow).toBe("Still working. You can close this and come back.");
    for (const t of Object.values(CARD_COPY)) expect(t).not.toMatch(/plate|layer|render|unlimited|guarantee/i);
  });
});

describe("polling", () => {
  it("every 2 s for 3 minutes, then gently, then it stops checking", () => {
    expect(POLL_INTERVAL_MS).toBe(2000);
    expect(POLL_MAX_MS).toBe(180_000);
    expect(pollDelay(0)).toBe(2000);
    expect(pollDelay(POLL_MAX_MS - 1)).toBe(2000);
    expect(pollDelay(POLL_MAX_MS)).toBe(SLOW_POLL_MS);
    expect(pollDelay(POLL_GIVE_UP_MS - 1)).toBe(SLOW_POLL_MS);
    expect(pollDelay(POLL_GIVE_UP_MS)).toBeNull();
  });
  it("the progress line turns into 'still working' after 3 minutes", () => {
    expect(progressText(1000)).toBe("Ozzy is working on it...");
    expect(progressText(POLL_MAX_MS - 1)).toBe("Ozzy is working on it...");
    expect(progressText(POLL_MAX_MS)).toBe("Still working. You can close this and come back.");
  });
  it("pollStep: done, failed (plain words) or keep waiting; an unreadable answer is just 'wait'", () => {
    expect(pollStep({ state: "done", result: convertOk(1) }, 5000)).toEqual({ next: "done" });
    expect(pollStep({ state: "failed", error: CONVERT_ERROR_TEXT.text_left, result: convertFail("text_left") }, 5000)).toEqual({ next: "failed", message: CONVERT_ERROR_TEXT.text_left });
    expect(pollStep({ state: "failed", result: convertFail("erase_failed") }, 5000)).toEqual({ next: "failed", message: "We couldn't clean this one up. Nothing was changed." });
    expect(pollStep({ state: "failed" }, 5000)).toEqual({ next: "failed", message: CONVERT_ERROR_TEXT.erase_failed });
    expect(pollStep({ state: "queued" }, 5000)).toEqual({ next: "wait", text: CARD_COPY.working });
    expect(pollStep({ state: "running" }, POLL_MAX_MS + 1)).toEqual({ next: "wait", text: CARD_COPY.slow });
    expect(pollStep(null, 1000)).toEqual({ next: "wait", text: CARD_COPY.working });
  });
});

describe("start errors", () => {
  it("404 not_available hides the card; paywall / busy / limit show the server's own sentence; the rest is generic", () => {
    expect(startError(404, { code: "not_available", error: "x" })).toEqual({ message: CARD_COPY.notAvailable, hide: true });
    expect(startError(402, { error: "Editing ads comes with a paid plan." })).toEqual({ message: "Editing ads comes with a paid plan.", hide: false });
    expect(startError(429, { error: CONVERT_ERROR_TEXT.daily_limit })).toEqual({ message: CONVERT_ERROR_TEXT.daily_limit, hide: false });
    expect(startError(409, { error: CONVERT_ERROR_TEXT.not_flat })).toEqual({ message: CONVERT_ERROR_TEXT.not_flat, hide: false });
    expect(startError(500, { error: "Boom: stack trace" })).toEqual({ message: CARD_COPY.generic, hide: false });
    expect(startError(402, null)).toEqual({ message: CARD_COPY.generic, hide: false });
  });
  it("a 409 busy carries the running job: follow it", () => {
    expect(runningJobId(409, { code: "busy", jobId: "j9" })).toBe("j9");
    expect(runningJobId(409, { code: "not_flat", jobId: "j9" })).toBeNull();
    expect(runningJobId(500, { code: "busy", jobId: "j9" })).toBeNull();
    expect(runningJobId(409, { code: "busy" })).toBeNull();
  });
});

describe("button", () => {
  it("off while starting, working or done, or when the parent says so; on when idle or after a failure", () => {
    expect(buttonDisabled("idle", false)).toBe(false);
    expect(buttonDisabled("failed", undefined)).toBe(false);
    expect(buttonDisabled("idle", true)).toBe(true);
    for (const p of ["starting", "working", "done"] as const) expect(buttonDisabled(p, false)).toBe(true);
  });
});
