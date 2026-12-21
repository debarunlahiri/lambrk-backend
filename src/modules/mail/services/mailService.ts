import { brandName } from '../templates/verificationEmail';
import nodemailer, { Transporter } from 'nodemailer';

/**
 * Outgoing email over SMTP. With SMTP_HOST empty nothing is sent: the message is written to the log instead,
 * which is what you want on a dev machine.
 */
let transporter: Transporter | null = null;

const configured = () => !!process.env.SMTP_HOST?.trim();

function transport(): Transporter {
  if (!transporter) {
    const port = Number(process.env.SMTP_PORT || 465);
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465,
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
    console.log(
      `[mail] SMTP_HOST is empty, not sending. To: ${to}\n  Subject: ${subject}\n  ${text.replace(/\n/g, '\n  ')}`,
    );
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
