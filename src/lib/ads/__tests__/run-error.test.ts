import { describe, expect, it } from "vitest";
import { describeRunError, RUN_ERROR_COPY, SITE_RETRY_HINT } from "../run-error";

describe("describeRunError", () => {
  it("strips the job prefix and hides HTTP codes for unreachable sites", () => {
    const v = describeRunError("extract: We couldn't open this website. Check the address is right and the site is publicly reachable, then try again. (HTTP 403 Forbidden at https://x.com)");
    expect(v).toEqual({ kind: "site", message: RUN_ERROR_COPY.unreachable });
    expect(v.message).not.toMatch(/extract|HTTP|403/);
  });
  it("maps the other extract failures to site copy", () => {
    expect(describeRunError("extract: site returned no readable content").message).toBe(RUN_ERROR_COPY.unreadable);
    expect(describeRunError("extract: We couldn't read what this business sells from its website. Try another page").message).toBe(RUN_ERROR_COPY.noOffer);
    expect(describeRunError("extract: This address can't be used (it isn't a public website): x").message).toBe(RUN_ERROR_COPY.notPublic);
  });
  it("says it is on our side when an extract error is not a site problem", () => {
    expect(describeRunError("extract: TypeError: cannot read properties of undefined")).toEqual({ kind: "other", message: RUN_ERROR_COPY.other });
    expect(describeRunError("extract: llm returned invalid JSON").kind).toBe("other");
  });
  it("is honest about a bot wall: no promise to get past it, and the describe path is the way forward", () => {
    const v = describeRunError("extract: We couldn't open this website. Check the address is right and the site is publicly reachable, then try again. (crawl failed: browser(3): bot challenge page | fetch: bot challenge page)");
    expect(v).toEqual({ kind: "site", message: RUN_ERROR_COPY.blocked });
    expect(v.message).toMatch(/This site blocks automatic visitors/);
    expect(v.message).toMatch(/one sentence what you sell/);
    expect(v.message).not.toMatch(/crawl|browser|fetch/);
  });
  it("offers the describe path on every site problem that isn't a bad address", () => {
    for (const k of ["unreachable", "blocked", "unreadable", "noOffer", "site"] as const) expect(RUN_ERROR_COPY[k]).toMatch(/Or tell Ozzy in one sentence what you sell\./);
    expect(SITE_RETRY_HINT).toMatch(/one sentence what you sell/);
    expect(describeRunError("extract: We couldn't open this website. (crawl failed: browser(3): no readable text | fetch: no readable text)").kind).toBe("site");
  });
  it("hides internal words", () => {
    expect(describeRunError("reaped: run abandoned or stuck")).toEqual({ kind: "stopped", message: RUN_ERROR_COPY.stopped });
    expect(describeRunError("no ad passed QC")).toEqual({ kind: "no_ads", message: RUN_ERROR_COPY.noAds });
    expect(describeRunError("plan: gateway 500 upstream")).toEqual({ kind: "other", message: RUN_ERROR_COPY.other });
    expect(describeRunError(null).kind).toBe("other");
  });
});
