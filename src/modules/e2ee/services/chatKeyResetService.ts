import { createHash } from 'crypto';
import jwt from 'jsonwebtoken';

import * as e2eeRepo from '../repositories/e2eeRepository';
import { emailVerification, maskEmail, RequestContext } from '../../auth/services/emailVerificationService';
import { comparePassword } from '../../auth/utils/crypto';
import { httpError } from '../../../utils/apiError';

/**
 * Replacing a chat key locks the person out of older messages and changes what others see for them, so a
 * signed-in session isn't enough: they confirm it through the way the account was registered. An account with a
 * verified email (which every Google account has) gets a code there; one without confirms its password.
 */

async function findAccount(userId: string) {
  const user = await e2eeRepo.findUserForKeyReset(userId);
  if (!user) throw httpError(404, 'User not found');
  const email = user.email && user.emailVerifiedAt ? user.email : null;
  // A Google account's password is random and unknown to its owner.
  if (!email && user.firebaseUid) throw httpError(403, 'Add and verify an email address first');
  return { ...user, email };
}

/** How this person will be asked to confirm. */
export async function resetMethod(userId: string) {
  const { email } = await findAccount(userId);
  return email ? { method: 'email', email: maskEmail(email) } : { method: 'password', email: null };
}

export async function sendResetCode(userId: string, ctx: RequestContext) {
  const user = await findAccount(userId);
  if (!user.email) throw httpError(400, 'Confirm with your password instead');
  const name = user.displayName ?? user.username;
  const sent = await emailVerification.issue(userId, user.email, 'CHAT_PIN_RESET', ctx, name);
  return { method: 'email', email: sent.email };
}

/** A secret of its own, so this short-lived pass can never be mistaken for a sign-in token. */
const tokenSecret = () => `${process.env.JWT_SECRET || 'default-secret'}:chat-key-reset`;
const TOKEN_MINUTES = 10;

/** Ties a pass to the key being replaced, so it stops working once that key is gone. */
const fingerprint = (publicKey: string) => createHash('sha256').update(publicKey).digest('hex');

/**
 * Step one of starting again: checks the emailed code, or the password where the account has no email, and
 * returns a pass to replace the current key with.
 */
export async function verifyReset(userId: string, proof: any, ctx: RequestContext) {
  const user = await findAccount(userId);
  const current = await e2eeRepo.findChatKey(userId);
  if (!current) throw httpError(400, 'There is no chat key to replace');
  if (user.email) {
    const code = String(proof?.code ?? '');
    if (!code) throw httpError(400, 'Enter the code sent to your email');
    await emailVerification.verify(userId, code, ctx, 'CHAT_PIN_RESET');
  } else {
    const password = String(proof?.password ?? '');
    if (!password || !(await comparePassword(password, user.password))) {
      throw httpError(403, 'That password isn’t right');
    }
  }
  const token = jwt.sign({ userId, key: fingerprint(current.publicKey) }, tokenSecret(), {
    expiresIn: TOKEN_MINUTES * 60,
  });
  return { token };
}

/** Step two: throws unless [token] is a current pass to replace [publicKey]. */
export function requireResetToken(userId: string, publicKey: string, token: unknown) {
  try {
    const pass = jwt.verify(String(token ?? ''), tokenSecret()) as { userId?: string; key?: string };
    if (pass.userId === userId && pass.key === fingerprint(publicKey)) return;
  } catch {
    // Missing, altered or expired: the same answer for each.
  }
  throw httpError(403, 'Confirm it’s you again. Update the app if you aren’t asked to.');
}
