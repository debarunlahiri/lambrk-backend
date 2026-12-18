import nodemailer, { Transporter } from "nodemailer";

/**
 * Outgoing email over SMTP. With SMTP_HOST empty nothing is sent: the message is written to the log instead,
 * which is what you want on a dev machine.
 */
let transporter: Transporter | null = null;

const configured = () => !!process.env.SMTP_HOST?.trim();
export const brandName = () => process.env.MAIL_FROM_NAME?.trim() || "Lambrk";

function transport(): Transporter {
  if (!transporter) {
    const port = Number(process.env.SMTP_PORT || 465);
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === "true" : port === 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD } : undefined,
    });
  }
  return transporter;
}

export interface MailResult {
  messageId: string | null;
  /** False when SMTP isn't configured and the email only went to the log. */
  delivered: boolean;
}

export async function sendMail(to: string, subject: string, text: string, html: string): Promise<MailResult> {
  if (!configured()) {
    console.log(`[mail] SMTP_HOST is empty, not sending. To: ${to}\n  Subject: ${subject}\n  ${text.replace(/\n/g, "\n  ")}`);
    return { messageId: null, delivered: false };
  }
  const address = process.env.MAIL_FROM_ADDRESS?.trim() || process.env.SMTP_USER;
  const info = await transport().sendMail({
    from: { name: brandName(), address: address! },
    to,
    subject,
    text,
    html,
  });
  return { messageId: info.messageId ?? null, delivered: true };
}

const escape = (v: string) => v.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** The verification email: plain text and a simple, dark-on-light HTML version. */
export function verificationEmail(code: string, minutes: number, name?: string | null) {
  const brand = brandName();
  const hello = name ? `Hi ${name},` : "Hi,";
  const subject = `${code} is your ${brand} verification code`;
  const text =
    `${hello}\n\nYour ${brand} verification code is ${code}.\n` +
    `It expires in ${minutes} minutes. If you didn't ask for it, you can ignore this email.\n\n${brand}`;
  const html =
    `<div style="font-family:Arial,Helvetica,sans-serif;max-width:420px;margin:auto;padding:24px;color:#111">` +
    `<h2 style="margin:0 0 12px">${escape(brand)}</h2>` +
    `<p>${escape(hello)}</p><p>Your verification code is</p>` +
    `<p style="font-size:34px;letter-spacing:8px;font-weight:700;margin:16px 0">${escape(code)}</p>` +
    `<p style="color:#555">It expires in ${minutes} minutes. If you didn't ask for it, you can ignore this email.</p></div>`;
  return { subject, text, html };
}
