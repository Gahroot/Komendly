import { describe, expect, it } from "vitest";
import {
  approvedPauses, PROPOSAL_COOLDOWN_DAYS, PROPOSAL_TTL_DAYS, askLine, askedRecently, latestDecisions, numbersFor, parseProposalProps, pendingProposals, proposePauses, reasonFor, titleFor,
  type AdStat, type ProposalEventRow,
} from "../approvals";

const ad = (o: Partial<AdStat> & { metaAdId: string }): AdStat => ({ adId: `k${o.metaAdId}`, campaignId: "900", headline: `Ad ${o.metaAdId}`, active: true, ageDays: 10, spendMinor: 0, sales: 0, leads: 0, ...o });

describe("proposePauses", () => {
  it("proposes an ad that spent $20+ with no results while the others brought some", () => {
    const r = proposePauses([ad({ metaAdId: "1", spendMinor: 2500 }), ad({ metaAdId: "2", spendMinor: 3000, sales: 3 }), ad({ metaAdId: "3", spendMinor: 1000, sales: 1 })], "USD");
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ metaAdId: "1", spentMinor: 2500, resultKind: "sales", othersResults: 4 });
  });
  it("says leads when the other ads brought leads, not sales", () => {
    const r = proposePauses([ad({ metaAdId: "1", spendMinor: 2500 }), ad({ metaAdId: "2", leads: 5 })], "USD");
    expect(r[0]).toMatchObject({ resultKind: "leads", othersResults: 5 });
  });
  it("stays quiet when nothing else has results (we can't tell a weak ad from missing tracking)", () => {
    expect(proposePauses([ad({ metaAdId: "1", spendMinor: 9000 }), ad({ metaAdId: "2", spendMinor: 9000 })], "USD")).toEqual([]);
    expect(proposePauses([ad({ metaAdId: "1", spendMinor: 9000 }), ad({ metaAdId: "2", sales: 1 })], "USD")).toEqual([]);
  });
  it("skips new ads, small spend, paused ads and ads with results", () => {
    const winner = ad({ metaAdId: "9", sales: 4 });
    expect(proposePauses([ad({ metaAdId: "1", spendMinor: 2500, ageDays: 2 }), winner], "USD")).toEqual([]);
    expect(proposePauses([ad({ metaAdId: "1", spendMinor: 1999 }), winner], "USD")).toEqual([]);
    expect(proposePauses([ad({ metaAdId: "1", spendMinor: 5000, active: false }), winner], "USD")).toEqual([]);
    expect(proposePauses([ad({ metaAdId: "1", spendMinor: 5000, leads: 1 }), winner], "USD")).toEqual([]);
  });
  it("never proposes the last running ad in a campaign", () => {
    expect(proposePauses([ad({ metaAdId: "1", spendMinor: 5000, campaignId: "A" }), ad({ metaAdId: "2", sales: 5, campaignId: "B" })], "USD")).toEqual([]);
    const two = proposePauses([ad({ metaAdId: "1", spendMinor: 5000 }), ad({ metaAdId: "2", spendMinor: 4000 }), ad({ metaAdId: "3", sales: 6 })], "USD");
    expect(two.map((d) => d.metaAdId)).toEqual(["1", "2"]);
    const all = proposePauses([ad({ metaAdId: "1", spendMinor: 5000 }), ad({ metaAdId: "2", spendMinor: 4000 }), ad({ metaAdId: "3", sales: 6, active: false }), ad({ metaAdId: "4", sales: 6, active: false })], "USD");
    expect(all.map((d) => d.metaAdId)).toEqual(["1"]); // the second would leave nothing running
  });
  it("proposes at most three, the biggest spenders first", () => {
    const losers = ["1", "2", "3", "4", "5"].map((id, i) => ad({ metaAdId: id, spendMinor: 3000 + i * 100 }));
    const r = proposePauses([...losers, ad({ metaAdId: "9", sales: 9 })], "USD");
    expect(r.map((d) => d.metaAdId)).toEqual(["5", "4", "3"]);
  });
});

describe("words", () => {
  const p = { headline: "Spring sale", spentMinor: 2350, currency: "USD", resultKind: "sales" as const, othersResults: 4, windowDays: 7 };
  it("gives a title, one reason sentence, numbers and an ask line", () => {
    expect(titleFor(p)).toBe("Pause “Spring sale”?");
    expect(titleFor({ headline: null })).toBe("Pause “this ad”?");
    expect(reasonFor(p)).toBe("It spent $23.50 in the last 7 days and brought no sales. Your other ads brought 4.");
    expect(numbersFor(p)).toEqual([{ label: "Spent", value: "$23.50" }, { label: "Sales", value: "0" }, { label: "Your other ads", value: "4" }]);
    expect(askLine(p)).toBe("Ozzy wants to pause “Spring sale”: $23.50 spent in 7 days, no sales.");
  });
});

describe("state", () => {
  const now = new Date("2026-12-10T12:00:00Z");
  const props = (id: string, metaAdId = "11") => ({ proposalId: id, type: "pause_ad", metaAdId, adId: null, campaignId: "9", headline: "A", currency: "USD", spentMinor: 3000, resultKind: "sales", othersResults: 3, windowDays: 7 });
  const prop = (id: string, daysAgo: number, metaAdId = "11"): ProposalEventRow => ({ createdAt: new Date(now.getTime() - daysAgo * 86_400_000), props: props(id, metaAdId) });
  const dec = (proposalId: string, decision: string, minsAfter = 0): ProposalEventRow => ({ createdAt: new Date(now.getTime() - 1000 + minsAfter * 60_000), props: { proposalId, decision } });

  it("parses only a usable proposal", () => {
    expect(parseProposalProps(props("a"))?.metaAdId).toBe("11");
    expect(parseProposalProps({ ...props("a"), metaAdId: "not-a-number" })).toBeNull();
    expect(parseProposalProps(null)).toBeNull();
    expect(parseProposalProps({ ...props("a"), type: "delete_everything" })).toBeNull();
  });
  it("newest answer wins", () => {
    const m = latestDecisions([dec("a", "approved", 0), dec("a", "undone", 5), dec("b", "declined")]);
    expect(m.get("a")).toBe("undone");
    expect(m.get("b")).toBe("declined");
  });
  it("pending = not answered and not older than the TTL, newest first", () => {
    const p = pendingProposals([prop("old", PROPOSAL_TTL_DAYS + 1), prop("a", 1), prop("b", 0.2), prop("done", 1)], [dec("done", "declined")], now);
    expect(p.map((x) => x.props.proposalId)).toEqual(["b", "a"]);
    expect(new Date(p[0]!.expiresAt).getTime()).toBeGreaterThan(now.getTime());
  });
  it("an undone approval does not come back as pending", () => {
    expect(pendingProposals([prop("a", 1)], [dec("a", "approved"), dec("a", "undone", 1)], now)).toEqual([]);
  });
  it("lists ads the owner paused and hasn't turned back on, newest first", () => {
    const r = approvedPauses([prop("a", 20, "11"), prop("b", 10, "12"), prop("c", 5, "13"), prop("d", 3, "14")], [dec("a", "approved", 0), dec("b", "approved", 10), dec("b", "undone", 20), dec("c", "declined"), dec("a", "approved", 30)]);
    expect(r.map((x) => x.proposalId)).toEqual(["a"]);
    expect(approvedPauses([prop("a", 20), prop("b", 5, "12")], [dec("a", "approved", 0), dec("b", "approved", 60)]).map((x) => x.proposalId)).toEqual(["b", "a"]);
  });
  it("we don't ask about the same ad again inside the cooldown", () => {
    expect(askedRecently("11", [prop("a", PROPOSAL_COOLDOWN_DAYS - 1)], now)).toBe(true);
    expect(askedRecently("11", [prop("a", PROPOSAL_COOLDOWN_DAYS + 1)], now)).toBe(false);
    expect(askedRecently("12", [prop("a", 1)], now)).toBe(false);
  });
});
