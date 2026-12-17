import { describe, expect, it } from "vitest";
import { findConcurrency } from "../src/finder";
import { discoveryPerTick, MAX_FIND_PER_TICK } from "../src/loop";

const off = { voiceEnabled: false, discoveryPerTick: 10 };
describe("discovery throughput overrides", () => {
  it("keeps today's defaults when no env is set", () => {
    expect(discoveryPerTick(off, {})).toBe(MAX_FIND_PER_TICK);
    expect(findConcurrency({})).toBe(6);
  });
  it("lets the operator raise places per tick and concurrency, with hard ceilings", () => {
    expect(discoveryPerTick(off, { KLY_FIND_PER_TICK: "80" })).toBe(80);
    expect(discoveryPerTick(off, { KLY_FIND_PER_TICK: "5000" })).toBe(200);
    expect(findConcurrency({ KLY_FIND_CONCURRENCY: "14" })).toBe(14);
    expect(findConcurrency({ KLY_FIND_CONCURRENCY: "500" })).toBe(24);
  });
  it("ignores junk values", () => {
    expect(discoveryPerTick(off, { KLY_FIND_PER_TICK: "abc" })).toBe(MAX_FIND_PER_TICK);
    expect(discoveryPerTick(off, { KLY_FIND_PER_TICK: "0" })).toBe(MAX_FIND_PER_TICK);
    expect(findConcurrency({ KLY_FIND_CONCURRENCY: "-3" })).toBe(6);
  });
});
