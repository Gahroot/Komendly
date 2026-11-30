import nodemailer from "nodemailer";
import { routeMail } from "@/lib/ops/agent/policy";
import { fileOwnerAlertTask, opsRerouteActive } from "@/lib/ops/agent/reroute-server";

export interface AdsMail {
  to: string;
  subject: string;
  text: string;
  html: string;
  headers?: Record<string, string>;
  /** Per-mail Reply-To (else SMTP_REPLY_TO). */
  replyTo?: string;
  /** Per-mail From (else SMTP_FROM). */
  from?: string;
}

export type MailOutcome = "sent" | "logged";

/**
 * Send via SMTP (Resend). Logs instead of sending when SMTP isn't configured or ADS_EMAIL_LOG_ONLY=1
 * (use that for local testing so no real user gets mail).
 */
export async function sendAdsMail(mail: AdsMail): Promise<MailOutcome> {
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM, ADS_EMAIL_LOG_ONLY } = process.env;
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS || ADS_EMAIL_LOG_ONLY === "1") {
    console.info(`[ads-mail] (log only) to=${mail.to} subject=${JSON.stringify(mail.subject)}\n${mail.text}`);
    return "logged";
  }
  // Ops agent re-route (flag ops_agent + engine live + OPS_AGENT_REROUTE=1): owner alerts become ops tasks unless
  // only a human can act; Reply-To moves from Nolan's inbox to the agent mailbox. Off: unchanged.
  let replyTo = mail.replyTo;
  if (await opsRerouteActive()) {
    const route = routeMail(mail, { active: true, defaultReplyTo: process.env.SMTP_REPLY_TO, env: process.env, now: new Date() });
    if (route.action === "task") { await fileOwnerAlertTask(route.task); return "logged"; }
    replyTo = route.replyTo;
  }
  const port = Number(SMTP_PORT || 587);
  const transporter = nodemailer.createTransport({ host: SMTP_HOST, port, secure: port === 465, auth: { user: SMTP_USER, pass: SMTP_PASS } });
  await transporter.sendMail({ from: mail.from || SMTP_FROM || SMTP_USER, replyTo: replyTo || process.env.SMTP_REPLY_TO || undefined, to: mail.to, subject: mail.subject, text: mail.text, html: mail.html, headers: mail.headers });
  return "sent";
}

export function appBaseUrl(fallbackOrigin: string): string {
  return (process.env.NEXT_PUBLIC_APP_URL || fallbackOrigin).replace(/\/$/, "");
}
