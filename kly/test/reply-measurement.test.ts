// Dec 2026 reply audit: autoresponders, helpdesk tickets and "verify you are human" challenges were counted as replies.
// Samples below are the real Kly inbound messages from prod (addresses kept generic).
import { describe, expect, it } from "vitest";
import { automatedReason, classifyInbound } from "../../src/lib/ads/outbound/inbound";
import { inboundReplyProps } from "../src/replies";

const msg = (o: { from: string; subject: string; body: string; headers?: string; ctype?: string }) =>
  [`From: ${o.from}`, `Subject: ${o.subject}`, "In-Reply-To: <abc@trykomendly.com>", "Message-ID: <in1@x.com>", ...(o.headers ? [o.headers] : []), `Content-Type: ${o.ctype ?? "text/plain"}`, "", o.body].join("\r\n");

describe("automated vs real replies", () => {
  const bots: Array<[string, string, string]> = [
    ["gary@hardsurfacerescue.com", "Your email requires verification verify#ON80ion3nVILqQEFoWog", "The message you sent requires that you verify that you are a real live human being and not a spam source."],
    ["support+noreply@kodree.com", "Re: your next facebook ad", "Hello, Thank you for reaching out! We've received your request and will get back to you as soon as possible."],
    ["info@strapsco.com", "Re: ads from your website", "Customer Conversation Thanks for contacting StrapsCo! Your message is important to us. We do our best to reply to all messages within 2 business days."],
    ["qw72eg2pllxov4dy@email.gorgias.com", "ads from your website", "Hi there, I'm sorry you received a message that raised concerns. A colleague is looking into it."],
    ["contact@terrakaffe.com", "Re: ads from your website", "We've received your message and will be reaching out to help as soon as we can. A quick note - we work on tickets in order from oldest to newest."],
    ["info@pacificvisionhawaii.com", "Autoresponder", "Thank you for contacting us. Please note that this email address is not HIPAA compliant."],
    ["castlegap@castlegap.com", "Thank you for contacting us", "Thank you for contacting Castle Gap Jewelry! Your e-mail is important to us."],
    ["info@inayan.com", "Inayan Eskrima (info request)", "This is an automated response. Your message has been received."],
    ["info@downloadwellness.com", "We received your email!", "Greetings! We appreciate you writing us! For fastest reply please text us at 510.328.4098."],
  ];
  it.each(bots)("flags %s as automated", (from, subject, body) => {
    const c = classifyInbound(msg({ from, subject, body }));
    expect(c.kind).toBe("auto_reply");
    expect(c.autoReason).toBeTruthy();
    expect(inboundReplyProps(c, { mailbox: "a@one.com", leadId: "L1", inboundMessageId: "<in1@x.com>", now: new Date(0) })).toMatchObject({ auto: true, kind: "auto_reply" });
  });

  const people: Array<[string, string, string, string]> = [
    ["hello@heatherxstudio.com", "Re: your next facebook ad", "Hi Nolan, Thank you for taking the time to reach out to HeatherXStudio and for sharing more about this opportunity. At this time we're not able to take this on.", "reply"],
    ["info@koriderm.com", "Re: your next facebook ad", "Hi Nolan, Thank you for following up and sharing your sample advertisement with us. Kindly send your proposal directly.", "reply"],
    ["aaron@stoll.law", "Re: a free gift for you", "no", "reply"],
    ["tbraddy@pappaspainting.com", "Re: made you something", "STOP", "unsubscribe"],
  ];
  it.each(people)("keeps %s as a person", (from, subject, body, kind) => {
    const c = classifyInbound(msg({ from, subject, body }));
    expect(c.kind).toBe(kind);
    expect(inboundReplyProps(c, { mailbox: null, leadId: null, inboundMessageId: null, now: new Date(0) })).not.toHaveProperty("auto");
  });

  it("a stop inside an autoresponder-looking message is still honoured", () => {
    expect(classifyInbound(msg({ from: "info@x.com", subject: "Re: hi", body: "Stop. Thank you for contacting us." })).kind).toBe("unsubscribe");
  });

  it("auto headers win", () => {
    expect(automatedReason({ from: "a@b.com", subject: "Re: hi", text: "sure", headers: "Auto-Submitted: auto-replied" })).toBe("auto-submitted header");
    expect(automatedReason({ from: "a@b.com", subject: "Re: hi", text: "sounds good, send more" })).toBeNull();
  });

  it("decodes base64 HTML-only replies instead of keeping raw MIME", () => {
    const html = Buffer.from("<html><body><div>No thanks, we are all set.</div></body></html>").toString("base64");
    const raw = msg({ from: "sean@legacy.org", subject: "Re: a free gift for you", ctype: 'multipart/alternative; boundary="b1"', body: ["--b1", "Content-Type: text/html; charset=utf-8", "Content-Transfer-Encoding: base64", "", html, "--b1--"].join("\r\n") });
    const c = classifyInbound(raw);
    expect(c.snippet).toContain("No thanks, we are all set.");
    expect(c.snippet).not.toMatch(/base64|Content-Type/);
  });
});

describe("shop-support 'you did not place an order' bot (Dec 2026: 5 of 7 were counted as interested)", () => {
  it("is automated, but a person asking about an order is not", async () => {
    const { automatedReason: why } = await import("../../src/lib/ads/outbound/inbound");
    const base = { from: "support@shop.example", subject: "Re: made you something" };
    expect(why({ ...base, text: "According to your email address, we have detected that you did not place an order in our online shop. Could you please check your order details again?" })).toBe("autoresponder text");
    expect(why({ ...base, text: "Hi, I don't see an order from you. What is this ad about?" })).toBeNull();
  });
});
