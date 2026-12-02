// The "reset your password" email: plain, from Komendly, one button, one hour. Pure (no Prisma, no mailer).
import { renderEmailLayout } from "@/lib/email/layout";

export const RESET_SUBJECT = "Reset your Komendly password";
const IGNORE_LINE = "If you didn't ask for this, ignore this email.";

export function passwordResetEmail(name: string | null, link: string, baseUrl: string): { subject: string; text: string; html: string } {
  const hi = `Hi${name ? ` ${name}` : " there"},`;
  return {
    subject: RESET_SUBJECT,
    text: `${hi}\n\nUse this link to choose a new Komendly password:\n${link}\n\nThe link works for 1 hour, and only once.\n\n${IGNORE_LINE} Your password stays the same.`,
    html: renderEmailLayout({
      appUrl: baseUrl,
      preheader: "Choose a new password. The link works for 1 hour.",
      heading: "Choose a new password",
      paragraphs: [hi, "Use the button below to choose a new Komendly password. The link works for 1 hour, and only once."],
      button: { label: "Choose a new password", href: link },
      note: `${IGNORE_LINE} Your password stays the same.`,
    }),
  };
}
