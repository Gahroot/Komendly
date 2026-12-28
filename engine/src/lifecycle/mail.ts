// SMTP (Resend) for lifecycle emails; same SMTP_* env as the web app.
import nodemailer from "nodemailer";

export interface OutMail {
  to: string;
  subject: string;
  text: string;
  html: string;
  headers: Record<string, string>;
  /** Per-email From override (e.g. the founder note); default SMTP_FROM. */
  from?: string;
  /** Per-email Reply-To override; default SMTP_REPLY_TO. */
  replyTo?: string;
}

export type SendMail = (mail: OutMail) => Promise<void>;

/** Process-wide hook applied by every SMTP sender (null = send unchanged). */
export type MailRouter = (mail: OutMail) => Promise<OutMail | null>;
let mailRouter: MailRouter | null = null;
export function setMailRouter(r: MailRouter | null): void { mailRouter = r; }

export function smtpConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS);
}

export function createSmtpSender(env: NodeJS.ProcessEnv = process.env): SendMail {
  const port = Number(env.SMTP_PORT || 587);
  const transporter = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port,
    secure: port === 465,
    pool: true,
    maxConnections: 3,
    connectionTimeout: 20_000,
    greetingTimeout: 20_000,
    socketTimeout: 60_000,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
  });
  const from = env.SMTP_FROM || env.SMTP_USER;
  const defaultReplyTo = env.SMTP_REPLY_TO || undefined;
  return async (m) => {
    // Ops agent re-route (opsagent/route.ts registers it when live + OPS_AGENT_REROUTE=1): may turn an owner alert into
    // an ops task (returns null = don't send) or move Reply-To off Nolan's inbox.
    const routed = mailRouter ? await mailRouter({ ...m, replyTo: m.replyTo || defaultReplyTo }) : m;
    if (!routed) return;
    m = routed;
    await transporter.sendMail({ from: m.from || from, replyTo: m.replyTo || defaultReplyTo, to: m.to, subject: m.subject, text: m.text, html: m.html || undefined, headers: m.headers });
  };
}
