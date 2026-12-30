// Classify one raw inbound message from an outbound mailbox (IMAP): bounce (DSN), spam complaint (ARF), reply,
// unsubscribe-style reply, or auto-reply. Pure; the engine maps the result onto leads/sends/suppressions.

export type InboundKind = "bounce" | "complaint" | "unsubscribe" | "reply" | "auto_reply" | "other";

export interface InboundClass {
  kind: InboundKind;
  /** Message-IDs this message refers to (In-Reply-To / References / embedded original headers). */
  refs: string[];
  /** Failed recipient for DSNs, when present. */
  failedRecipient: string | null;
  fromAddress: string | null;
  subject: string;
  /** First lines of the human text, for the founder alert. */
  snippet: string;
  /** kind "auto_reply": why it's automatic (header, subject, ticket system, challenge, autoresponder text). */
  autoReason?: string | null;
}

function header(head: string, name: string): string {
  const re = new RegExp(`^${name}:[ \\t]*((?:.*)(?:\\r?\\n[ \\t].*)*)`, "im");
  return (head.match(re)?.[1] ?? "").replace(/\r?\n[ \t]+/g, " ").trim();
}

const STOP_RE = /^\s*(unsubscribe|stop|remove( me)?|take me off|no thanks|not interested|do not (contact|email)|don'?t (contact|email))\b/i;
const STOP_ANY_RE = /\b(unsubscribe|remove me|take me off (your|the) list|stop emailing|do not contact|don'?t contact|opt.?out)\b/i;

/** The human part of a reply: drop quoted lines and everything after "On ... wrote:". */
export function replyText(body: string): string {
  const lines: string[] = [];
  for (const l of body.split(/\r?\n/)) {
    if (/^On .+wrote:\s*$/i.test(l.trim()) || /^-{2,}\s*Original Message/i.test(l.trim()) || /^From: /i.test(l.trim())) break;
    if (l.trim().startsWith(">")) continue;
    lines.push(l);
  }
  return lines.join("\n").trim();
}

function decodePart(ph: string, content: string): string {
  if (/content-transfer-encoding:\s*base64/i.test(ph)) {
    try {
      return Buffer.from(content.replace(/\s+/g, ""), "base64").toString("utf8");
    } catch {
      return content;
    }
  }
  if (!/quoted-printable/i.test(ph)) return content;
  return content.replace(/=\r?\n/g, "").replace(/(?:=[0-9A-F]{2})+/gi, (seq) => {
    const bytes = seq.match(/[0-9A-F]{2}/gi)!.map((h) => parseInt(h, 16));
    return Buffer.from(bytes).toString("utf8");
  });
}

function htmlText(html: string): string {
  return html.replace(/<(style|script)[^>]*>[\s\S]*?<\/\1>/gi, " ").replace(/<br\s*\/?>|<\/(p|div|tr|li)>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"');
}

/**
 * The readable text of a message: text/plain first, else text/html stripped; walks nested multiparts and decodes base64 /
 * quoted-printable (Outlook and helpdesk replies are often base64 HTML only, which used to land as raw MIME in snippets).
 */
function textPart(raw: string, head: string, depth = 0): string {
  const ctype = header(head, "Content-Type");
  const body = raw.slice(head.length).replace(/^\r?\n/, "");
  const boundary = ctype.match(/boundary="?([^";\s]+)"?/i)?.[1];
  if (!boundary || depth > 3) {
    const decoded = decodePart(head, body);
    return /text\/html/i.test(ctype) ? htmlText(decoded) : decoded;
  }
  let html: string | null = null;
  for (const part of body.split(`--${boundary}`)) {
    const sep = part.search(/\r?\n\r?\n/);
    if (sep === -1) continue;
    const ph = part.slice(0, sep).replace(/^\r?\n/, "");
    if (/content-type:\s*multipart\//i.test(ph)) {
      const inner = textPart(part.replace(/^\r?\n/, ""), ph, depth + 1);
      if (inner.trim()) return inner;
      continue;
    }
    const content = part.slice(sep).trim();
    if (/content-type:\s*text\/plain/i.test(ph)) return decodePart(ph, content);
    if (html === null && /content-type:\s*text\/html/i.test(ph)) html = htmlText(decodePart(ph, content));
  }
  return html ?? body;
}

// Automated mail that is not a person answering: helpdesk/ticket acknowledgements, challenge-response ("verify you are
// a human") filters and autoresponders without the standard headers. Counted apart from real replies (Dec 2026 audit:
// most Kly "replies" were these).
const AUTO_SENDER_RE = /^(no-?reply|do-?not-?reply|noreply|mailer|autoreply|auto-?responder|notifications?)([+._-].*)?@|[+._-]no-?reply@|@([a-z0-9-]+\.)*(gorgias|zendesk|freshdesk|helpscout|zohodesk|kayako|intercom-mail|desk-mail|hubspot-inbox|reamaze|gladly|kustomer)\.(com|io|net)$/i;
const AUTO_SUBJECT_RE = /^(autoresponder|auto[- ]?response|thank you for (contacting|reaching out|your (email|message|inquiry))|thanks for (contacting|reaching out|your (email|message))|we('ve| have)? received your (email|message|request|inquiry)|your (inquiry|request|email|message) (has been|was) received|your email requires verification|verify your email (address )?to deliver|\[?(ticket|case|request) ?#)|\bverify#|\(info request\)\s*$|\bticket #?\d+|\bcase #?\d+/i;
const AUTO_BODY_RE = /\b(verify that you are a (real )?(live )?human|requires that you verify|this is an automated (response|reply|message)|this (email|message) (is|was) (sent )?automatically|auto(matic|mated)?[- ]?generated (response|reply|message)|do not reply to this (email|message)|we('ve| have) received your (message|email|request|inquiry) and (will|one of)|your (message|email|request) (has been|is) (received|important to us)|we (will|'ll) (get back to|respond to|reply to) you (as soon as|within|shortly)|(reply|respond) to all (messages|emails|inquiries) within|tickets? in (the )?order|a (member of our|colleague) .{0,30}(will|is) (be )?(in touch|looking into it|get back)|for (the )?fastest (reply|response),? (please )?(text|call)|our (support|customer service) team (is available|will)|not hipaa compliant|we have detected that you did not place an order)\b/i;

/** Why a message is automated (not a person answering), or null. Pure; also used to backfill stored replies. */
export function automatedReason(m: { from: string | null; subject: string; text: string; headers?: string }): string | null {
  const h = m.headers ?? "";
  if (/^Auto-Submitted:\s*auto-(replied|generated)/im.test(h) || /^X-Autoreply:/im.test(h) || /^X-Autorespond:/im.test(h)) return "auto-submitted header";
  if (/^Precedence:\s*(auto_reply|bulk|junk)/im.test(h)) return "precedence header";
  if (/^(automatic reply|auto(matic)?[- ]?reply|out of (the )?office)/i.test(m.subject.trim())) return "out-of-office subject";
  if (m.from && AUTO_SENDER_RE.test(m.from.trim())) return "system or helpdesk sender";
  const subject = m.subject.replace(/^\s*((re|fw|fwd|aw)\s*:\s*)+/i, "").trim();
  if (AUTO_SUBJECT_RE.test(subject)) return "autoresponder subject";
  if (AUTO_BODY_RE.test(m.text.slice(0, 3000))) return "autoresponder text";
  return null;
}

export function classifyInbound(raw: string): InboundClass {
  const sep = raw.search(/\r?\n\r?\n/);
  const head = sep === -1 ? raw : raw.slice(0, sep);
  const body = sep === -1 ? "" : raw.slice(sep);
  const from = header(head, "From");
  const fromAddress = (from.match(/<([^>]+)>/)?.[1] ?? from.match(/[^\s<>"]+@[^\s<>"]+/)?.[0] ?? "").toLowerCase() || null;
  const subject = header(head, "Subject");
  const ctype = header(head, "Content-Type");
  const refs = [...new Set(`${header(head, "In-Reply-To")} ${header(head, "References")} ${body.match(/^Message-ID:.*$/gim)?.join(" ") ?? ""}`.match(/<[^<>\s]+@[^<>\s]+>/g) ?? [])];
  const failed = raw.match(/^(?:Final-Recipient|Original-Recipient):\s*rfc822;\s*<?([^\s>]+@[^\s>]+)>?/im)?.[1] ?? header(head, "X-Failed-Recipients").split(",")[0]?.trim() ?? "";
  const text = textPart(raw, head);
  const snippet = replyText(text).replace(/\s+/g, " ").slice(0, 400);
  const base = { refs, failedRecipient: failed ? failed.toLowerCase() : null, fromAddress, subject, snippet };

  if (/report-type="?feedback-report/i.test(ctype) || /^Feedback-Type:\s*abuse/im.test(raw)) return { ...base, kind: "complaint" };
  const daemon = /mailer-daemon|postmaster|mail delivery (subsystem|system)/i.test(from);
  if (/report-type="?delivery-status/i.test(ctype) || (daemon && /(undeliver|delivery (status|failure|has failed)|failure notice|returned mail|address not found)/i.test(`${subject} ${text.slice(0, 2000)}`))) {
    // Delayed DSNs are not bounces.
    if (/^Action:\s*delayed/im.test(raw) && !/^Action:\s*failed/im.test(raw)) return { ...base, kind: "other" };
    return { ...base, kind: "bounce" };
  }
  if (/^Auto-Submitted:\s*auto-(replied|generated)/im.test(head) || /^X-Autoreply:/im.test(head) || /^(automatic reply|auto(matic)?[- ]?reply|out of (the )?office)/i.test(subject)) return { ...base, kind: "auto_reply", autoReason: "out-of-office header or subject" };
  const human = replyText(text);
  // Content-based detection comes after: a person typing "stop" wins over any autoresponder pattern (the opt-out must always be honoured).
  if (STOP_RE.test(human) || STOP_RE.test(subject) || (human.length < 400 && STOP_ANY_RE.test(human))) return { ...base, kind: "unsubscribe" };
  const autoReason = automatedReason({ from: fromAddress, subject, text: human, headers: head });
  if (autoReason) return { ...base, kind: "auto_reply", autoReason };
  if (refs.length > 0 || /^re:/i.test(subject)) return { ...base, kind: "reply" };
  return { ...base, kind: "other" };
}
