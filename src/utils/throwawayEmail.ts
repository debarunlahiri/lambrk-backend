/** Inboxes made to be thrown away, the usual way bulk and under-age sign-ups get a code. Not a complete list. */
const THROWAWAY = new Set([
  'mailinator.com',
  'guerrillamail.com',
  'guerrillamail.info',
  'sharklasers.com',
  '10minutemail.com',
  '10minutemail.net',
  'temp-mail.org',
  'tempmail.com',
  'tempmail.net',
  'tempmailo.com',
  'throwawaymail.com',
  'yopmail.com',
  'yopmail.net',
  'getnada.com',
  'nada.email',
  'trashmail.com',
  'trashmail.net',
  'dispostable.com',
  'maildrop.cc',
  'fakeinbox.com',
  'mintemail.com',
  'mohmal.com',
  'emailondeck.com',
  'moakt.com',
  'mail.tm',
  'spamgourmet.com',
  'mytemp.email',
]);

export const isThrowawayEmail = (email: string): boolean =>
  THROWAWAY.has(email.trim().toLowerCase().split('@')[1] ?? '');
