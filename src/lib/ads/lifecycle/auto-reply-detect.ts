// Is an inbound reply automatic (out-of-office, auto-responder, list mail)? Pure. The inbound route stamps
// email_replied props.auto=true with it, and the lifecycle loader ignores those: only a person's reply stops the drips.
export interface InboundForAuto {
  subject: string;
  text?: string | null;
  /** Lower- or mixed-case header names; missing = unknown. */
  headers?: Record<string, string | null | undefined>;
}

const SUBJECT_RE = /^(auto(matic)?[ -]?(reply|response|antwort)|autoreply|out of (the )?office|ooo\b|away from (the )?office|on (vacation|holiday|leave)|abwesenheit|absence|r[ée]ponse automatique|respuesta autom[áa]tica|risposta automatica)|\bout of (the )?office\b|\bautomatic reply\b|\bauto[- ]?reply\b|\bautoresponder\b/i;
const BODY_RE = /\b(i am|i'm|i will be) (currently )?(out of (the )?office|away|on (vacation|holiday|leave|annual leave))\b|\bthis is an automatic (reply|response|message)\b|\bauto-?generated (reply|message)\b|\bi will (respond|reply|get back to you) (to your (email|message) )?(when|upon|on) my return\b/i;

/** The reason it's automatic, or null for a person's reply. */
export function autoReplyReason(m: InboundForAuto): string | null {
  const h = (k: string) => String(m.headers?.[k] ?? m.headers?.[k.toLowerCase()] ?? "").trim().toLowerCase();
  const submitted = h("auto-submitted");
  if (submitted && submitted !== "no") return "auto-submitted";
  if (h("x-autoreply") || h("x-autorespond")) return "x-autoreply";
  if (/auto[_-]?reply|bulk|junk|list/.test(h("precedence"))) return "precedence";
  if (/\b(oof|autoreply|all)\b/.test(h("x-auto-response-suppress")) && SUBJECT_RE.test(m.subject.trim())) return "auto-response";
  if (SUBJECT_RE.test(m.subject.trim())) return "subject";
  if (BODY_RE.test((m.text ?? "").slice(0, 1500))) return "body";
  return null;
}
