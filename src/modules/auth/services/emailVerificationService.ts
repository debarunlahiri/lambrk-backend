import crypto from "crypto";
import type { Request } from "express";
import { prisma } from "../../../config/prisma";
import { sendMail, verificationEmail } from "../../mail/mailService";

export type OtpPurpose = "SIGNUP" | "LOGIN" | "RESEND" | "ADD_EMAIL" | "CHANGE_EMAIL";

const OTP_LENGTH = 6;
const OTP_TTL_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_SENDS_PER_HOUR = 5;
const GRACE_DAYS = Number(process.env.EMAIL_VERIFY_GRACE_DAYS || 3);
const MAIL_MAX_ATTEMPTS = Number(process.env.MAIL_MAX_ATTEMPTS || 8);

const fail = (status: number, message: string, extra: Record<string, unknown> = {}) =>
  Object.assign(new Error(message), { status, ...extra });

/** Where a request came from, kept with each code for support and abuse checks. */
export interface RequestContext {
  ip: string | null;
  userAgent: string | null;
}
export const contextOf = (req: Request): RequestContext => ({
  ip: (req.ip || req.socket?.remoteAddress || null)?.slice(0, 64) ?? null,
  userAgent: req.headers["user-agent"]?.toString().slice(0, 255) ?? null,
});

export const normalizeEmail = (raw: unknown): string => (typeof raw === "string" ? raw.trim().toLowerCase() : "");
export const isValidEmail = (e: string) => e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

export function maskEmail(email: string): string {
  const [name, domain = ""] = email.split("@");
  return `${name.slice(0, 1)}${"*".repeat(Math.max(1, Math.min(name.length - 1, 6)))}@${domain}`;
}

/** The code is never stored; only this keyed hash, tied to the code's own row and address. */
function hashCode(code: string, otpId: string, email: string): string {
  const key = process.env.OTP_SECRET || process.env.JWT_SECRET || "otp-secret-change-in-production";
  return crypto.createHmac("sha256", key).update(`${otpId}:${email}:${code}`).digest("hex");
}

const sameHash = (a: string, b: string) => {
  const x = Buffer.from(a, "hex");
  const y = Buffer.from(b, "hex");
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/** Milestones for the account's verification deadline. */
export const graceEndsAt = () => new Date(Date.now() + GRACE_DAYS * 24 * 60 * 60 * 1000);
/** A brand-new sign-up has no grace: it must verify before its first sign-in. */
export const NO_GRACE = new Date(0);

export interface VerificationState {
  verified: boolean;
  email: string | null;
  /** Unverified accounts that may still sign in until this moment. */
  deadline: string | null;
  daysLeft: number | null;
  /** True once unverified and out of grace: sign-in is refused until the code is entered. */
  blocked: boolean;
}

type UserLike = { email: string | null; emailVerifiedAt: Date | null; emailVerifyBy: Date | null };

export function verificationState(u: UserLike): VerificationState {
  if (u.emailVerifiedAt) return { verified: true, email: u.email, deadline: null, daysLeft: null, blocked: false };
  const by = u.emailVerifyBy;
  const active = !!by && by.getTime() > Date.now();
  return {
    verified: false,
    email: u.email,
    deadline: active ? by!.toISOString() : null,
    daysLeft: active ? Math.max(1, Math.ceil((by!.getTime() - Date.now()) / 86_400_000)) : 0,
    blocked: !active,
  };
}

export class EmailVerificationService {
  /**
   * Creates and emails a new code for [userId], replacing any code still waiting.
   * Throws 429 with `retryAfterSeconds` when asked too soon or too often.
   */
  async issue(userId: string, email: string, purpose: OtpPurpose, ctx: RequestContext, userName?: string | null) {
    const now = Date.now();
    const last = await prisma.emailOtp.findFirst({
      where: { userId },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true, sequence: true, status: true },
    });
    if (last && now - last.createdAt.getTime() < RESEND_COOLDOWN_MS) {
      const wait = Math.ceil((RESEND_COOLDOWN_MS - (now - last.createdAt.getTime())) / 1000);
      throw fail(429, `Please wait ${wait}s before asking for another code`, { retryAfterSeconds: wait });
    }
    const lastHour = await prisma.emailOtp.count({ where: { userId, createdAt: { gt: new Date(now - 3_600_000) } } });
    if (lastHour >= MAX_SENDS_PER_HOUR) {
      throw fail(429, "Too many codes requested. Try again in an hour.", { retryAfterSeconds: 3600 });
    }

    const id = crypto.randomUUID();
    const code = crypto.randomInt(0, 10 ** OTP_LENGTH).toString().padStart(OTP_LENGTH, "0");
    // Only one live code per account: older ones stop working the moment a new one is issued.
    const [, otp] = await prisma.$transaction([
      prisma.emailOtp.updateMany({
        where: { userId, status: "PENDING" },
        data: { status: "SUPERSEDED", supersededAt: new Date() },
      }),
      prisma.emailOtp.create({
        data: {
          id,
          userId,
          email,
          purpose,
          codeHash: hashCode(code, id, email),
          codeLength: OTP_LENGTH,
          maxAttempts: MAX_ATTEMPTS,
          sequence: (last?.sequence ?? 0) + 1,
          expiresAt: new Date(now + OTP_TTL_MS),
          requestIp: ctx.ip,
          userAgent: ctx.userAgent,
        },
      }),
    ]);

    // The first try runs now, so a wrong SMTP setting shows up in this request's log; retries run in the background.
    this.deliver(otp.id, email, code, userName).catch(() => {});
    return {
      email: maskEmail(email),
      expiresAt: otp.expiresAt.toISOString(),
      resendAvailableAt: new Date(now + RESEND_COOLDOWN_MS).toISOString(),
    };
  }

  /** Sends the email, and on failure tries again later with growing gaps (30s, 1m, 2m ... up to 1h). */
  private async deliver(otpId: string, email: string, code: string, name?: string | null, attempt = 1): Promise<void> {
    const mail = verificationEmail(code, OTP_TTL_MS / 60_000, name);
    try {
      const sent = await sendMail(email, mail.subject, mail.text, mail.html);
      await prisma.emailOtp.update({
        where: { id: otpId },
        data: {
          sendStatus: "SENT",
          sendAttempts: attempt,
          sentAt: new Date(),
          mailMessageId: sent.messageId,
          lastSendError: sent.delivered ? null : "SMTP not configured: written to the server log",
        },
      });
    } catch (e: any) {
      console.error(`[mail] verification email to ${email} failed (attempt ${attempt}):`, e?.message || e);
      const current = await prisma.emailOtp.findUnique({ where: { id: otpId }, select: { status: true, expiresAt: true } });
      const stillUseful = current?.status === "PENDING" && current.expiresAt.getTime() > Date.now();
      const giveUp = attempt >= MAIL_MAX_ATTEMPTS || !stillUseful;
      await prisma.emailOtp
        .update({
          where: { id: otpId },
          data: { sendStatus: giveUp ? "FAILED" : "QUEUED", sendAttempts: attempt, lastSendError: String(e?.message || e).slice(0, 500) },
        })
        .catch(() => {});
      if (!giveUp) {
        const delay = Math.min(30_000 * 2 ** (attempt - 1), 3_600_000);
        setTimeout(() => this.deliver(otpId, email, code, name, attempt + 1).catch(() => {}), delay).unref();
      }
    }
  }

  /**
   * Checks [code] against the user's live code. On success marks the account's email verified (and adopts the
   * address the code went to). Throws 400 with `attemptsLeft` on a wrong code, 429 once locked.
   */
  async verify(userId: string, code: string, ctx: RequestContext) {
    const otp = await prisma.emailOtp.findFirst({
      where: { userId, status: "PENDING" },
      orderBy: { createdAt: "desc" },
    });
    if (!otp) throw fail(400, "There is no code waiting. Ask for a new one.", { code: "NO_OTP" });

    const log = (success: boolean, reason: string) =>
      prisma.emailOtpAttempt.create({ data: { otpId: otp.id, success, reason, ip: ctx.ip, userAgent: ctx.userAgent } });

    if (otp.expiresAt.getTime() <= Date.now()) {
      await prisma.emailOtp.update({ where: { id: otp.id }, data: { status: "EXPIRED" } });
      await log(false, "EXPIRED");
      throw fail(400, "That code has expired. Ask for a new one.", { code: "OTP_EXPIRED" });
    }
    if (otp.attempts >= otp.maxAttempts) {
      await prisma.emailOtp.update({ where: { id: otp.id }, data: { status: "LOCKED", lockedAt: new Date() } });
      await log(false, "LOCKED");
      throw fail(429, "Too many wrong codes. Ask for a new one.", { code: "OTP_LOCKED" });
    }

    const supplied = (code || "").replace(/\s+/g, "");
    if (!/^\d{6}$/.test(supplied) || !sameHash(hashCode(supplied, otp.id, otp.email), otp.codeHash)) {
      const attempts = otp.attempts + 1;
      const locked = attempts >= otp.maxAttempts;
      await prisma.emailOtp.update({
        where: { id: otp.id },
        data: { attempts, ...(locked ? { status: "LOCKED", lockedAt: new Date() } : {}) },
      });
      await log(false, locked ? "LOCKED" : "WRONG_CODE");
      if (locked) throw fail(429, "Too many wrong codes. Ask for a new one.", { code: "OTP_LOCKED" });
      throw fail(400, "That code isn't right", { code: "OTP_WRONG", attemptsLeft: otp.maxAttempts - attempts });
    }

    // Someone else may have verified this address while the code was waiting.
    const taken = await prisma.user.findFirst({
      where: { id: { not: userId }, email: { equals: otp.email, mode: "insensitive" }, emailVerifiedAt: { not: null } },
      select: { id: true },
    });
    if (taken) throw fail(409, "That email is already used by another account");

    const now = new Date();
    await prisma.$transaction([
      prisma.emailOtp.update({
        where: { id: otp.id },
        data: { status: "VERIFIED", verifiedAt: now, attempts: otp.attempts + 1 },
      }),
      prisma.emailOtpAttempt.create({
        data: { otpId: otp.id, success: true, reason: "OK", ip: ctx.ip, userAgent: ctx.userAgent },
      }),
      prisma.user.update({
        where: { id: userId },
        data: { email: otp.email, emailVerifiedAt: now, emailVerifyBy: null },
      }),
    ]);
    return { email: otp.email, purpose: otp.purpose };
  }

  /** Housekeeping: codes nobody used stop being "pending". */
  async expireOld() {
    await prisma.emailOtp.updateMany({
      where: { status: "PENDING", expiresAt: { lt: new Date() } },
      data: { status: "EXPIRED" },
    });
  }
}

export const emailVerification = new EmailVerificationService();

/**
 * Runs at startup. Accounts that existed before email verification get [GRACE_DAYS] from the first start after
 * the upgrade; Google accounts count as verified; abandoned, never-verified sign-ups are removed after a day.
 */
export async function prepareEmailVerification() {
  await prisma.$executeRaw`
    UPDATE users SET email_verified_at = created_at
    WHERE email_verified_at IS NULL AND firebase_uid IS NOT NULL`;
  const grace = graceEndsAt();
  const legacy = await prisma.user.updateMany({
    where: { emailVerifiedAt: null, emailVerifyBy: null },
    data: { emailVerifyBy: grace },
  });
  if (legacy.count) console.log(`[auth] ${legacy.count} existing account(s) have until ${grace.toISOString()} to verify their email`);
  await prisma.user.deleteMany({
    where: {
      emailVerifiedAt: null,
      emailVerifyBy: NO_GRACE,
      firebaseUid: null,
      createdAt: { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) },
    },
  });
  await emailVerification.expireOld();
}
