import type { OtpPurpose } from '../types';
import { prisma } from '../../../config/prisma';

export const OTP_LENGTH = 6;

export const MAX_ATTEMPTS = 5;

export const OTP_TTL_MS = 10 * 60 * 1000;

/** A brand-new sign-up has no grace: it must verify before its first sign-in. */
export const NO_GRACE = new Date(0);

export function findFirstEmailOtp(userId: string) {
  return prisma.emailOtp.findFirst({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true, sequence: true, status: true },
  });
}

export function countEmailOtps(userId: string, now: number) {
  return prisma.emailOtp.count({ where: { userId, createdAt: { gt: new Date(now - 3_600_000) } } });
}

export function transactionForEmailVerification(
  userId: string,
  id: `${string}-${string}-${string}-${string}-${string}`,
  email: string,
  purpose: OtpPurpose,
  hashCode: string,
  sequence: number | undefined,
  now: number,
  ip: string | null,
  userAgent: string | null,
) {
  return prisma.$transaction([
    prisma.emailOtp.updateMany({
      where: { userId, status: 'PENDING' },
      data: { status: 'SUPERSEDED', supersededAt: new Date() },
    }),
    prisma.emailOtp.create({
      data: {
        id,
        userId,
        email,
        purpose,
        codeHash: hashCode,
        codeLength: OTP_LENGTH,
        maxAttempts: MAX_ATTEMPTS,
        sequence: (sequence ?? 0) + 1,
        expiresAt: new Date(now + OTP_TTL_MS),
        requestIp: ip,
        userAgent: userAgent,
      },
    }),
  ]);
}

export function updateEmailOtp(otpId: string, attempt: number, messageId: string | null, delivered: boolean) {
  return prisma.emailOtp.update({
    where: { id: otpId },
    data: {
      sendStatus: 'SENT',
      sendAttempts: attempt,
      sentAt: new Date(),
      mailMessageId: messageId,
      lastSendError: delivered ? null : 'SMTP not configured: written to the server log',
    },
  });
}

export function findEmailOtp(otpId: string) {
  return prisma.emailOtp.findUnique({
    where: { id: otpId },
    select: { status: true, expiresAt: true },
  });
}

export function updateEmailOtpForDeliver(otpId: string, giveUp: boolean, attempt: number, message: any, e: any) {
  return prisma.emailOtp.update({
    where: { id: otpId },
    data: {
      sendStatus: giveUp ? 'FAILED' : 'QUEUED',
      sendAttempts: attempt,
      lastSendError: String(message || e).slice(0, 500),
    },
  });
}

export function findFirstEmailOtpForVerify(userId: string) {
  return prisma.emailOtp.findFirst({
    where: { userId, status: 'PENDING' },
    orderBy: { createdAt: 'desc' },
  });
}

export function createEmailOtpAttempt(
  otpId: string,
  success: boolean,
  reason: string,
  ip: string | null,
  userAgent: string | null,
) {
  return prisma.emailOtpAttempt.create({ data: { otpId: otpId, success, reason, ip: ip, userAgent: userAgent } });
}

export function updateEmailOtpForVerify(otpId: string) {
  return prisma.emailOtp.update({ where: { id: otpId }, data: { status: 'EXPIRED' } });
}

export function updateEmailOtpForVerifyById(otpId: string) {
  return prisma.emailOtp.update({ where: { id: otpId }, data: { status: 'LOCKED', lockedAt: new Date() } });
}

export function recordFailedOtpAttempt(otpId: string, attempts: number, locked: boolean) {
  return prisma.emailOtp.update({
    where: { id: otpId },
    data: { attempts, ...(locked ? { status: 'LOCKED', lockedAt: new Date() } : {}) },
  });
}

export function findFirstUser(userId: string, email: string) {
  return prisma.user.findFirst({
    where: { id: { not: userId }, email: { equals: email, mode: 'insensitive' }, emailVerifiedAt: { not: null } },
    select: { id: true },
  });
}

export function transactionForVerify(
  otpId: string,
  now: Date,
  attempts: number,
  ip: string | null,
  userAgent: string | null,
  userId: string,
  email: string,
) {
  return prisma.$transaction([
    prisma.emailOtp.update({
      where: { id: otpId },
      data: { status: 'VERIFIED', verifiedAt: now, attempts: attempts + 1 },
    }),
    prisma.emailOtpAttempt.create({
      data: { otpId: otpId, success: true, reason: 'OK', ip: ip, userAgent: userAgent },
    }),
    prisma.user.update({
      where: { id: userId },
      data: { email: email, emailVerifiedAt: now, emailVerifyBy: null },
    }),
  ]);
}

export function updateManyEmailOtps() {
  return prisma.emailOtp.updateMany({
    where: { status: 'PENDING', expiresAt: { lt: new Date() } },
    data: { status: 'EXPIRED' },
  });
}

export function executeForPrepareEmailVerification() {
  return prisma.$executeRaw`
    UPDATE users SET email_verified_at = created_at
    WHERE email_verified_at IS NULL AND firebase_uid IS NOT NULL`;
}

export function updateManyUsers(grace: Date) {
  return prisma.user.updateMany({
    where: { emailVerifiedAt: null, emailVerifyBy: null },
    data: { emailVerifyBy: grace },
  });
}

export function deleteManyUsers() {
  return prisma.user.deleteMany({
    where: {
      emailVerifiedAt: null,
      emailVerifyBy: NO_GRACE,
      firebaseUid: null,
      createdAt: { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) },
    },
  });
}
