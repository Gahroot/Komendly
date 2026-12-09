// Provider adapter contract: registry, Stripe/Jobber registered without behaviour change, Cal.com + QuickBooks parsing,
// signatures, stage rules, payment link rules, owner-entered payment input.
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { nextStage } from "../providers/contract";
import { coverageRows, getProvider, PROVIDERS, providersWith } from "../providers/registry";
import { calBookingToStage, checkCalKeyShape, parseCalWebhook, verifyCalSignature } from "../providers/calcom";
import { isVoidedPayment, paymentInvoiceIds, parseQboWebhook, qboAuthorizeUrl, qboEnv, qboEstimateToStage, qboInvoiceLink, qboPaymentToPayment, signQboState, verifyIntuitSignature, verifyQboState } from "../providers/quickbooks";
import { jobberInvoiceToPayment, jobberRequestToOpportunity } from "../results";
import { invoiceToPayment } from "../stripe-read";
import { ownerPaidSchema } from "../contracts";

const NOW = Date.parse("2026-12-09T12:00:00Z");
const DAY = 86_400_000;

describe("registry", () => {
  it("every provider declares capabilities, auth kinds and normalizers", () => {
    expect(PROVIDERS.map((p) => p.id)).toEqual(["web_form", "meta_lead", "jobber", "stripe", "calcom", "quickbooks"]);
    for (const p of PROVIDERS) { expect(p.capabilities.length).toBeGreaterThan(0); expect(p.authKinds.length).toBeGreaterThan(0); }
    expect(providersWith("payment")).toEqual(["jobber", "stripe", "quickbooks"]);
    expect(providersWith("booking")).toEqual(["calcom"]);
    expect(getProvider("quickbooks").authKinds).toEqual(["oauth"]);
    expect(getProvider("calcom").authKinds).toEqual(["api_key", "webhook_secret"]);
  });
  it("Stripe and Jobber normalize through the registry exactly like the existing functions", () => {
    const inv = { id: "in_1", status: "paid", amount_paid: 5000, currency: "usd", customer_email: "A@x.co", metadata: { komendly_ref: "opp1" }, status_transitions: { paid_at: 1_700_000_000 } };
    expect(getProvider("stripe").normalize.invoice!(inv, { now: NOW })).toEqual([{ type: "payment", payment: invoiceToPayment(inv as never) }]);
    const jinv = { id: "J1", invoiceNumber: "1", total: 100, amounts: { paymentsTotal: 100 }, client: { emails: [{ address: "b@x.co" }] }, jobs: { nodes: [] } };
    expect(getProvider("jobber").normalize.invoice!(jinv, { now: NOW })).toEqual([{ type: "payment", payment: jobberInvoiceToPayment(jinv as never, "USD", NOW) }]);
    const req = { id: "R1", title: "Roof", client: { name: "Al", emails: [{ address: "al@x.co" }] } };
    expect(getProvider("jobber").normalize.request!(req, { now: NOW })).toEqual([{ type: "opportunity", opportunity: jobberRequestToOpportunity(req as never, NOW) }]);
  });
  it("coverage rows say what each source covers and when it is stale", () => {
    const rows = coverageRows({ calcom: { status: "connected", lastEventAt: NOW - 50 * DAY, lastOkAt: NOW }, quickbooks: { status: "connected", lastOkAt: NOW - 7 * 3_600_000, lastEventAt: null } }, NOW);
    expect(rows.map((r) => [r.key, r.state])).toEqual([["calcom", "stale"], ["quickbooks", "stale"]]);
    expect(rows[1]!.covers).toContain("payment");
    expect(coverageRows({ quickbooks: { status: null, lastEventAt: null } }, NOW)[0]!.state).toBe("not_connected");
  });
});

describe("stage rules", () => {
  const cur = (stage: string, outcome: string | null = null) => ({ stage, stageAt: NOW - DAY, outcome });
  it("advances, never regresses, later booking events win", () => {
    expect(nextStage(cur("responded"), { stage: "booked", occurredAt: NOW })).toBe("booked");
    expect(nextStage(cur("booked"), { stage: "cancelled", occurredAt: NOW })).toBe("cancelled");
    expect(nextStage(cur("cancelled"), { stage: "booked", occurredAt: NOW })).toBe("booked"); // rebooked
    expect(nextStage(cur("booked"), { stage: "cancelled", occurredAt: NOW - 2 * DAY })).toBeNull(); // late redelivery
    expect(nextStage(cur("quoted"), { stage: "booked", occurredAt: NOW })).toBeNull();
    expect(nextStage(cur("won", "won"), { stage: "quoted", occurredAt: NOW })).toBeNull();
    expect(nextStage(cur("held"), { stage: "quoted", occurredAt: NOW })).toBe("quoted");
  });
});

// Cal.com documented payloads (cal.com/help/webhooks): nested booking events, flat MEETING_ENDED, no-show update.
const calCreated = JSON.stringify({ triggerEvent: "BOOKING_CREATED", createdAt: "2026-12-08T09:30:00.538Z", payload: { title: "Strategy consult between BMS and John Doe", startTime: "2026-12-10T09:30:00Z", endTime: "2026-12-10T10:30:00Z", organizer: { id: 5, name: "BMS", email: "owner@bms.com" }, responses: { name: { value: "John Doe" }, email: { value: "john.doe@example.com" } }, attendees: [{ email: "John.Doe@example.com", name: "John Doe" }], uid: "bFJeNb2uX8ANpT3JL5EfXw", bookingId: 91, status: "ACCEPTED" } });
const calEnded = JSON.stringify({ triggerEvent: "MEETING_ENDED", id: 91, uid: "bFJeNb2uX8ANpT3JL5EfXw", title: "Consult", startTime: "2026-12-08T09:30:00.000Z", endTime: "2026-12-08T10:30:00.000Z", user: { email: "owner@bms.com" }, attendees: [{ id: 201, name: "John Doe", email: "john.doe@example.com", noShow: false }] });
const calNoShow = JSON.stringify({ triggerEvent: "BOOKING_NO_SHOW_UPDATED", createdAt: "2026-12-08T11:00:00.000Z", payload: { message: "x", attendees: [{ email: "john.doe@example.com", noShow: true }], bookingUid: "bFJeNb2uX8ANpT3JL5EfXw", bookingId: 91 } });

describe("Cal.com", () => {
  it("verifies X-Cal-Signature-256 (hex HMAC-SHA256 of the raw body)", () => {
    const sig = createHmac("sha256", "s3cret").update(calCreated).digest("hex");
    expect(verifyCalSignature(calCreated, sig, "s3cret")).toBe(true);
    expect(verifyCalSignature(calCreated + " ", sig, "s3cret")).toBe(false);
    expect(verifyCalSignature(calCreated, sig, "other")).toBe(false);
    expect(verifyCalSignature(calCreated, "no-secret-provided", "s3cret")).toBe(false);
    expect(verifyCalSignature(calCreated, null, "s3cret")).toBe(false);
  });
  it("maps created / meeting ended / no-show to booked / held / no_show for the attendee", () => {
    const b = calBookingToStage(parseCalWebhook(calCreated)!, "live", NOW)!;
    expect(b).toMatchObject({ provider: "calcom", objectId: "bFJeNb2uX8ANpT3JL5EfXw", stage: "booked", contactEmail: "john.doe@example.com", contactName: "John Doe", startsAt: Date.parse("2026-12-10T09:30:00Z") });
    expect(calBookingToStage(parseCalWebhook(calEnded)!, "live", NOW)).toMatchObject({ stage: "held", occurredAt: Date.parse("2026-12-08T10:30:00.000Z") });
    expect(calBookingToStage(parseCalWebhook(calNoShow)!, "live", NOW)).toMatchObject({ stage: "no_show" });
    const cancelled = calCreated.replace("BOOKING_CREATED", "BOOKING_CANCELLED");
    expect(calBookingToStage(parseCalWebhook(cancelled)!, "live", NOW)?.stage).toBe("cancelled");
    expect(parseCalWebhook(JSON.stringify({ triggerEvent: "PING", createdAt: "2026-12-08T09:30:00Z", payload: {} }))?.trigger).toBe("PING");
    expect(parseCalWebhook("not json")).toBeNull();
  });
  it("key shape: cal_live_ = live, cal_ = test, anything else refused", () => {
    expect(checkCalKeyShape("cal_live_abcdef0123456789abcd")).toMatchObject({ ok: true, mode: "live" });
    expect(checkCalKeyShape("cal_abcdef0123456789abcd")).toMatchObject({ ok: true, mode: "test" });
    expect(checkCalKeyShape("sk_live_x").ok).toBe(false);
  });
});

describe("QuickBooks Online", () => {
  it("verifies intuit-signature (base64 HMAC-SHA256 with the verifier token)", () => {
    const body = '{"eventNotifications":[]}';
    const sig = createHmac("sha256", "verifier").update(body).digest("base64");
    expect(verifyIntuitSignature(body, sig, "verifier")).toBe(true);
    expect(verifyIntuitSignature(body, sig, "nope")).toBe(false);
    expect(verifyIntuitSignature(body, sig, null)).toBe(false);
  });
  it("parses the legacy and the CloudEvents webhook formats; unread entities dropped", () => {
    const legacy = JSON.stringify({ eventNotifications: [{ realmId: "310687", dataChangeEvent: { entities: [{ id: "12", operation: "Create", name: "Payment", lastUpdated: "2026-11-18T16:08:22.702Z" }, { id: "1", operation: "Create", name: "Account" }] } }] });
    expect(parseQboWebhook(legacy)).toEqual([{ realmId: "310687", entity: "Payment", id: "12", operation: "Create", at: Date.parse("2026-11-18T16:08:22.702Z") }]);
    const ce = JSON.stringify([{ specversion: "1.0", id: "x", type: "qbo.invoice.void.v1", time: "2026-11-18T16:10:06.261Z", intuitentityid: "1234", intuitaccountid: "310687", data: {} }, { type: "qbo.account.created.v1", intuitentityid: "1", intuitaccountid: "310687" }]);
    expect(parseQboWebhook(ce)).toEqual([{ realmId: "310687", entity: "Invoice", id: "1234", operation: "Void", at: Date.parse("2026-11-18T16:10:06.261Z") }]);
    expect(parseQboWebhook("garbage")).toEqual([]);
  });
  it("payment -> GrowthPayment input; voids are recognised; invoice link needs email match AND invoice after inquiry", () => {
    const p = { Id: "77", TotalAmt: 30000, TxnDate: "2026-12-05", CurrencyRef: { value: "USD" }, Line: [{ Amount: 30000, LinkedTxn: [{ TxnId: "130", TxnType: "Invoice" }] }] };
    expect(paymentInvoiceIds(p)).toEqual(["130"]);
    expect(qboPaymentToPayment(p, { mode: "live", email: "a@x.co", reference: "opp1", now: NOW })).toMatchObject({ provider: "quickbooks", providerPaymentId: "77", kind: "qbo_payment", amountMinor: 3_000_000, currency: "USD", reference: "opp1", occurredAt: Date.parse("2026-12-05T12:00:00Z") });
    expect(isVoidedPayment({ Id: "77", TotalAmt: 0, PrivateNote: "Voided" })).toBe(true);
    expect(qboPaymentToPayment({ Id: "77", TotalAmt: 0, PrivateNote: "Voided" }, { mode: "live", email: null, reference: null, now: NOW })).toBeNull();
    const opps = [{ id: "o1", mode: "live", contactEmail: "a@x.co", receivedAt: NOW - 10 * DAY }];
    expect(qboInvoiceLink({ email: "a@x.co", createdAt: NOW - 5 * DAY }, "live", opps)).toBe("o1");
    expect(qboInvoiceLink({ email: "a@x.co", createdAt: NOW - 20 * DAY }, "live", opps)).toBeNull(); // invoiced before they wrote in
    expect(qboInvoiceLink({ email: "b@x.co", createdAt: NOW }, "live", opps)).toBeNull();
    expect(qboInvoiceLink({ email: "a@x.co", createdAt: NOW }, "test", opps)).toBeNull();
  });
  it("estimate -> quote stage (Rejected = lost)", () => {
    const e = { Id: "9", TotalAmt: 32000, TxnStatus: "Pending", BillEmail: { Address: "A@x.co" }, DocNumber: "1001", MetaData: { LastUpdatedTime: "2026-12-08T10:00:00Z" } };
    expect(qboEstimateToStage(e, { mode: "live", customer: null, now: NOW })).toMatchObject({ kind: "quote", stage: "quoted", contactEmail: "a@x.co", valueMinor: 3_200_000 });
    expect(qboEstimateToStage({ ...e, TxnStatus: "Rejected" }, { mode: "live", customer: null, now: NOW })?.stage).toBe("lost");
  });
  it("env read on call: unset = unavailable; sandbox flagged; signed state round-trips", () => {
    expect(qboEnv({})).toBeNull();
    const env = qboEnv({ INTUIT_CLIENT_ID: "id", INTUIT_CLIENT_SECRET: "sec", INTUIT_ENV: "sandbox" })!;
    expect(env).toMatchObject({ sandbox: true, apiBase: "https://sandbox-quickbooks.api.intuit.com", redirectUri: "https://www.komendly.com/api/integrations/quickbooks/callback" });
    expect(qboEnv({ INTUIT_CLIENT_ID: "id", INTUIT_CLIENT_SECRET: "sec" })!.sandbox).toBe(false);
    const st = signQboState({ workspaceId: "w", userId: "u", nonce: "n" }, "sec", NOW);
    expect(verifyQboState(st, "sec", NOW)).toEqual({ workspaceId: "w", userId: "u", nonce: "n" });
    expect(verifyQboState(st, "other", NOW)).toBeNull();
    expect(verifyQboState(st, "sec", NOW + 11 * 60_000)).toBeNull();
    expect(qboAuthorizeUrl(env, st)).toContain("scope=com.intuit.quickbooks.accounting");
  });
});

describe("owner-entered payment input", () => {
  it("accepts paid with a bank record; rejects a bad last 4", () => {
    expect(ownerPaidSchema.parse({ outcome: "paid", value: "30,000", paidOn: "2026-12-01", proofType: "bank_record", bankReference: "FED REF 123", accountLast4: "4321" })).toMatchObject({ proofType: "bank_record", accountLast4: "4321" });
    expect(ownerPaidSchema.safeParse({ outcome: "paid", accountLast4: "43a1" }).success).toBe(false);
    expect(ownerPaidSchema.safeParse({ outcome: "maybe" }).success).toBe(false);
  });
});
