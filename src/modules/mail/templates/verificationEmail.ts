import type { OtpPurpose } from '../../auth/types';

export const brandName = () => process.env.MAIL_FROM_NAME?.trim() || 'Lambrk';

const escape = (v: string) =>
  v.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** The verification email: plain text and a simple, dark-on-light HTML version. */
export function verificationEmail(code: string, minutes: number, name?: string | null, purpose?: OtpPurpose) {
  // Someone who didn't ask to reset has an account to secure, not a mail to ignore.
  const unasked =
    purpose === 'CHAT_PIN_RESET'
      ? "Entering it resets your chat PIN. If you didn't ask for it, change your password now."
      : "If you didn't ask for it, you can ignore this email.";
  const brand = brandName();
  const hello = name ? `Hi ${name},` : 'Hi,';
  const subject = `${code} is your ${brand} verification code`;
  const text =
    `${hello}\n\nYour ${brand} verification code is ${code}.\n` +
    `It expires in ${minutes} minutes. ${unasked}\n\n${brand}`;
  const html =
    `<div style="font-family:Arial,Helvetica,sans-serif;max-width:420px;margin:auto;padding:24px;color:#111">` +
    `<h2 style="margin:0 0 12px">${escape(brand)}</h2>` +
    `<p>${escape(hello)}</p><p>Your verification code is</p>` +
    `<p style="font-size:34px;letter-spacing:8px;font-weight:700;margin:16px 0">${escape(code)}</p>` +
    `<p style="color:#555">It expires in ${minutes} minutes. ${escape(unasked)}</p></div>`;
  return { subject, text, html };
}
