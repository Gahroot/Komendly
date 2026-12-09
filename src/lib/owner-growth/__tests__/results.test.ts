// Batch 2 pure logic: payment matching (reference vs association), refunds, Stripe/Jobber/Meta mapping, coverage, summary, digest.
import { describe, expect, it } from "vitest";
import { applyRefunds, jobberInvoiceToPayment, jobberRequestToOpportunity, matchPayment, metaLeadToOpportunity, opportunityOutcome } from "../results";
import { checkKeyShape, fetchStripeBatch, invoiceToPayment, probeKey, sessionToPayment } from "../stripe-read";
import { buildSummary, coverage, renderDigest, STRIPE_STALE_MS, type SummaryInput } from "../summary";

const NOW = Date.parse("2026-12-09T15:00:00Z");
const DAY = 86_400_000;
const opp = (o: Partial<{ id: string; mode: string; source: string; sourceObjectId: string; contactEmail: string | null; receivedAt: number }> = {}) => ({ id: "o1", mode: "live", source: "web_form", sourceObjectId: "s_1", contactEmail: "jane@x.co", receivedAt: NOW - 10 * DAY, ...o });

describe("matchPayment", () => {
  const pay = { provider: "stripe" as const, mode: "live" as const, reference: null as string | null, customerEmail: "Jane@x.co", occurredAt: NOW };
  it("explicit reference = reference link; same email only = association", () => {
    expect(matchPayment({ ...pay, reference: "o1", customerEmail: null }, [opp()])).toEqual({ opportunityId: "o1", link: "reference" });
    expect(matchPayment(pay, [opp()])).toEqual({ opportunityId: "o1", link: "association" });
  });
  it("Jobber request id reference matches the jobber opportunity", () => {
    expect(matchPayment({ ...pay, provider: "jobber", reference: "REQ1", customerEmail: null }, [opp({ id: "o2", source: "jobber", sourceObjectId: "REQ1" })])).toEqual({ opportunityId: "o2", link: "reference" });
  });
  it("no association when the inquiry came after the payment, too long before, or test vs live", () => {
    expect(matchPayment(pay, [opp({ receivedAt: NOW + 1000 })])).toBeNull();
    expect(matchPayment(pay, [opp({ receivedAt: NOW - 400 * DAY })])).toBeNull();
    expect(matchPayment(pay, [opp({ mode: "test" })])).toBeNull();
  });
});

describe("refunds and outcome", () => {
  it("counts each refund once; partial then full", () => {
    const a = applyRefunds({ amountMinor: 10000, refundedMinor: 0, refundIds: [] }, [{ id: "re_1", amount: 2500, currency: "usd" }]);
    expect(a).toMatchObject({ refundedMinor: 2500, status: "partially_refunded", changed: true });
    const again = applyRefunds({ amountMinor: 10000, ...a }, [{ id: "re_1", amount: 2500, currency: "usd" }]);
    expect(again).toMatchObject({ refundedMinor: 2500, changed: false });
    expect(applyRefunds({ amountMinor: 10000, ...a }, [{ id: "re_2", amount: 9000, currency: "usd" }])).toMatchObject({ refundedMinor: 10000, status: "refunded" });
  });
  it("outcome is net of refunds; a reference beats an association", () => {
    const o = opportunityOutcome([
      { providerPaymentId: "in_1", amountMinor: 50000, refundedMinor: 10000, currency: "USD", link: "association", occurredAt: NOW - DAY },
      { providerPaymentId: "in_2", amountMinor: 20000, refundedMinor: 0, currency: "USD", link: "reference", occurredAt: NOW },
    ]);
    expect(o).toMatchObject({ outcome: "won", valueMinor: 60000, currency: "USD", outcomeLink: "reference", outcomeRef: "in_2" });
    expect(opportunityOutcome([{ providerPaymentId: "in_1", amountMinor: 100, refundedMinor: 100, currency: "USD", link: "reference", occurredAt: NOW }])?.outcome).toBe("refunded");
  });
});

describe("stripe read", () => {
  it("accepts restricted keys only", () => {
    expect(checkKeyShape("sk_live_abc")).toMatchObject({ ok: false });
    expect(checkKeyShape("rk_live_abcdefghijklmnop1234")).toEqual({ ok: true, mode: "live", label: "rk_live_…1234" });
    expect(checkKeyShape("rk_test_abcdefghijklmnop9999")).toMatchObject({ ok: true, mode: "test" });
    expect(checkKeyShape("hello").ok).toBe(false);
  });
  it("maps paid invoices and one-off checkouts; skips subscription checkouts and invoice-backed sessions", () => {
    expect(invoiceToPayment({ id: "in_1", livemode: true, status: "paid", amount_paid: 45000, currency: "usd", customer_email: "Jane@x.co", payment_intent: "pi_1", metadata: { komendly_ref: "opp_9" }, created: 1, status_transitions: { paid_at: NOW / 1000 } }))
      .toMatchObject({ providerPaymentId: "in_1", currency: "USD", customerEmail: "jane@x.co", reference: "opp_9", occurredAt: NOW, mode: "live" });
    expect(invoiceToPayment({ id: "in_2", livemode: true, status: "open", amount_paid: 0, currency: "usd", customer_email: null, payment_intent: null, created: 1 })).toBeNull();
    const base = { id: "cs_1", livemode: false, mode: "payment", status: "complete", payment_status: "paid", amount_total: 9900, currency: "eur", customer_details: { email: "a@b.co" }, payment_intent: "pi_2", invoice: null, client_reference_id: "opp_7", created: NOW / 1000 };
    expect(sessionToPayment(base)).toMatchObject({ kind: "checkout", mode: "test", currency: "EUR", reference: "opp_7" });
    expect(sessionToPayment({ ...base, mode: "subscription" })).toBeNull();
    expect(sessionToPayment({ ...base, invoice: "in_3" })).toBeNull();
  });
  it("names the missing permission and pages through lists", async () => {
    const denied = (async (u: string) => new Response(JSON.stringify({ error: { message: "no" } }), { status: u.includes("/refunds") ? 403 : 200 })) as typeof fetch;
    expect(await probeKey(denied, "rk")).toMatchObject({ ok: false, error: expect.stringContaining("Charges and Refunds") });
    const seen: string[] = [];
    const f = (async (u: string) => {
      seen.push(u);
      const url = new URL(u);
      if (url.pathname.endsWith("/invoices")) return new Response(JSON.stringify(url.searchParams.get("starting_after")
        ? { data: [{ id: "in_b", livemode: true, status: "paid", amount_paid: 200, currency: "usd", customer_email: null, payment_intent: null, created: 1 }], has_more: false }
        : { data: [{ id: "in_a", livemode: true, status: "paid", amount_paid: 100, currency: "usd", customer_email: null, payment_intent: null, created: 1 }], has_more: true }));
      if (url.pathname.endsWith("/refunds")) return new Response(JSON.stringify({ data: [{ id: "re_1", amount: 50, currency: "usd", payment_intent: "pi", status: "succeeded", created: 1 }, { id: "re_2", amount: 50, currency: "usd", payment_intent: "pi", status: "failed", created: 1 }] }));
      return new Response(JSON.stringify({ data: [] }));
    }) as typeof fetch;
    const b = await fetchStripeBatch(f, "rk", { sinceMs: NOW });
    expect(b.payments.map((p) => p.providerPaymentId)).toEqual(["in_a", "in_b"]);
    expect(b.refunds.map((r) => r.id)).toEqual(["re_1"]);
  });
});

describe("jobber + meta mapping", () => {
  it("request -> opportunity; invoice with money collected -> payment referencing the request", () => {
    expect(jobberRequestToOpportunity({ id: "REQ1", title: "Gutter cleaning", createdAt: "2026-12-09T14:00:00Z", client: { name: "Jo", emails: [{ address: "Jo@x.co", primary: true }] }, property: { address: { postalCode: "78701" } } }, NOW))
      .toMatchObject({ source: "jobber", sourceObjectId: "REQ1", contactEmail: "jo@x.co", zip: "78701", service: "Gutter cleaning" });
    expect(jobberInvoiceToPayment({ id: "INV1", amounts: { paymentsTotal: 125.5 }, jobs: { nodes: [{ id: "J1", request: { id: "REQ1" } }] } }, "usd", NOW))
      .toMatchObject({ provider: "jobber", amountMinor: 12550, currency: "USD", reference: "REQ1" });
    expect(jobberInvoiceToPayment({ id: "INV2", amounts: { paymentsTotal: 0 } }, "USD", NOW)).toBeNull();
  });
  it("meta lead -> opportunity with the form answers", () => {
    expect(metaLeadToOpportunity({ leadgenId: "L1", pageId: "P", name: "Al", email: "AL@x.co", phone: null, zip: "10001-2", answers: [{ label: "What do you need?", text: "New roof" }], receivedAt: new Date(NOW) }))
      .toMatchObject({ source: "meta_lead", sourceObjectId: "L1", contactEmail: "al@x.co", zip: "10001", message: "What do you need?: New roof" });
  });
});

const cov = (over: Partial<Parameters<typeof coverage>[0]> = {}) => coverage({
  now: NOW, webForm: { hasLink: true, lastEventAt: NOW - DAY }, meta: { connected: false, lastEventAt: null }, jobber: { status: null, lastEventAt: null },
  stripe: { status: "connected", mode: "live", lastOkAt: NOW - 1000, lastEventAt: NOW - DAY, lastError: null }, ...over,
});

describe("coverage", () => {
  it("connected / not connected / stale / error per channel", () => {
    expect(cov().map((c) => [c.key, c.state])).toEqual([["web_form", "connected"], ["meta_lead", "not_connected"], ["jobber", "not_connected"], ["stripe", "connected"]]);
    expect(cov({ stripe: { status: "connected", mode: "live", lastOkAt: NOW - STRIPE_STALE_MS - 1, lastEventAt: null, lastError: null } })[3].state).toBe("stale");
    expect(cov({ jobber: { status: "reconnect", lastEventAt: null } })[2].state).toBe("error");
  });
});

describe("summary + digest", () => {
  const input = (over: Partial<SummaryInput> = {}): SummaryInput => ({
    now: NOW, days: 30, paused: false, hasStandingPolicy: true, opps: [], payments: [], attempts: [], pendingCreatedAt: [], coverage: cov(),
    costs: { feeMinor: 19700, feeLabel: "Ozzy plan", trackedSpendMinor: 0, spendNote: null }, ...over,
  });
  it("silent week = one 'no activity' line", () => {
    const s = buildSummary(input());
    expect(s.nothingHappened).toBe(true);
    const d = renderDigest(s, { businessName: "Acme", url: "https://x/ads/growth" });
    expect(d.subject).toBe("Acme: no activity this week");
    expect(d.text.split("\n")[0]).toMatch(/^No activity in the last 30 days/);
  });
  it("verified vs association vs owner-entered vs pipeline; tests excluded", () => {
    const s = buildSummary(input({
      opps: [
        { id: "a", mode: "live", stage: "won", receivedAt: NOW - 5 * DAY, outcome: "won", outcomeEvidence: "provider", outcomeLink: "reference", outcomeValueMinor: 40000, outcomeAt: NOW - DAY, ozzyReplied: true },
        { id: "b", mode: "live", stage: "won", receivedAt: NOW - 5 * DAY, outcome: "won", outcomeEvidence: "provider", outcomeLink: "association", outcomeValueMinor: 10000, outcomeAt: NOW - DAY, ozzyReplied: false },
        { id: "c", mode: "live", stage: "won", receivedAt: NOW - 3 * DAY, outcome: "won", outcomeEvidence: "owner", outcomeLink: null, outcomeValueMinor: 7000, outcomeAt: NOW - DAY, ozzyReplied: false },
        { id: "d", mode: "live", stage: "handed_off", receivedAt: NOW - 9 * DAY, outcome: null, outcomeEvidence: null, outcomeLink: null, outcomeValueMinor: null, outcomeAt: null, ozzyReplied: false },
        { id: "t", mode: "test", stage: "new", receivedAt: NOW - DAY, outcome: null, outcomeEvidence: null, outcomeLink: null, outcomeValueMinor: null, outcomeAt: null, ozzyReplied: false },
      ],
      payments: [
        { mode: "live", amountMinor: 40000, refundedMinor: 0, currency: "USD", occurredAt: NOW - DAY, opportunityId: "a", link: "reference" },
        { mode: "live", amountMinor: 10000, refundedMinor: 0, currency: "USD", occurredAt: NOW - DAY, opportunityId: "b", link: "association" },
        { mode: "live", amountMinor: 5000, refundedMinor: 1000, currency: "USD", occurredAt: NOW - DAY, opportunityId: null, link: null },
        { mode: "test", amountMinor: 99999, refundedMinor: 0, currency: "USD", occurredAt: NOW - DAY, opportunityId: "t", link: "reference" },
      ],
      attempts: [{ state: "sent", mode: "live", createdAt: NOW - DAY, sentAt: NOW - DAY, updatedAt: NOW - DAY, handoff: false, test: false }],
      pendingCreatedAt: [NOW - 3 * 3_600_000],
    }));
    expect(s.verified).toMatchObject({ outcomes: 2, cashMinor: 50000, byReference: 1, ozzyLinked: 1, associationOnly: 1, otherPayments: 1, otherCashMinor: 4000, refundedMinor: 1000 });
    expect(s.ownerEntered).toEqual({ won: 1, lost: 0, valueMinor: 7000 });
    expect(s.pipeline).toEqual([{ stage: "handed_off", count: 1, oldestDays: 9, medianDays: 9 }]);
    expect(s.newInquiries).toBe(4);
    expect(s.approvals).toEqual({ pending: 1, oldestHours: 3 });
    expect(s.next).toMatch(/Review 1 reply/);
    const d = renderDigest(s, { businessName: "Acme", url: "https://x/ads/growth" });
    expect(d.subject).toContain("$500 verified");
    expect(d.text).toContain("Same customer only: 1 (not counted as Ozzy's)");
    expect(d.text).toContain("Costs: Komendly $197");
  });
  it("a stale payment source is listed as blocked and drives the next action", () => {
    const s = buildSummary(input({ coverage: cov({ stripe: { status: "error", mode: "live", lastOkAt: null, lastEventAt: null, lastError: "Stripe refused the key." } }), opps: [{ id: "d", mode: "live", stage: "new", receivedAt: NOW - DAY, outcome: null, outcomeEvidence: null, outcomeLink: null, outcomeValueMinor: null, outcomeAt: null, ozzyReplied: false }] }));
    expect(s.blocked).toEqual(["Stripe: Stripe refused the key."]);
    expect(s.next).toBe("Reconnect Stripe.");
  });
});
