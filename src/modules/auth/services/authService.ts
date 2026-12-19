import { prisma } from "../../../config/prisma";
import {
  generateRandomUsername,
  generateRandomPassword,
  generateRecoveryToken,
  hashPassword,
  comparePassword,
  hashRecoveryToken,
  generateAccessToken,
  generateRefreshToken,
  verifyRefreshToken,
  generateQRCodeData,
} from "../utils/crypto";
import QRCode from "qrcode";
import { getAuth } from "firebase-admin/auth";
import { getFirebaseAdmin } from "../config/firebase";
import {
  emailVerification,
  isValidEmail,
  maskEmail,
  normalizeEmail,
  verificationState,
  NO_GRACE,
  RequestContext,
  graceEndsAt as graceEndsAtFromNow,
} from "./emailVerificationService";

const httpError = (status: number, message: string, extra: Record<string, unknown> = {}) =>
  Object.assign(new Error(message), { status, ...extra });

export class AuthService {
  /** Usernames: 3-30 letters, numbers or underscores; unique ignoring case. */
  static readonly USERNAME_RE = /^[A-Za-z0-9_]{3,30}$/;
  static readonly RESERVED = new Set([
    "admin",
    "administrator",
    "root",
    "support",
    "lambrk",
    "moderator",
    "mod",
    "system",
    "null",
    "undefined",
    // Pages of the website: lambrk.com/<username> is the profile link.
    "accounts", "bookmarks", "community", "compass", "compose", "discover", "docs", "drafts", "explore", "files",
    "hot", "login", "loopmix", "messages", "notifications", "post", "profile", "recover", "register", "search",
    "settings", "setup", "splitease", "stories", "stride", "user", "api", "uploads",
  ]);

  private async isTaken(username: string): Promise<boolean> {
    const hit = await prisma.user.findFirst({
      where: { username: { equals: username, mode: "insensitive" } },
      select: { id: true },
    });
    return !!hit;
  }

  /** Live check for the sign-up form. Never reveals anything beyond "available or not". */
  async checkUsername(raw: string) {
    const username = (raw || "").trim();
    if (!AuthService.USERNAME_RE.test(username)) {
      return {
        available: false,
        message: "Use 3-30 letters, numbers or underscores",
      };
    }
    if (
      AuthService.RESERVED.has(username.toLowerCase()) ||
      (await this.isTaken(username))
    ) {
      return {
        available: false,
        message: "That username is already taken",
        suggestion: await this.uniqueUsernameFrom(username),
      };
    }
    return { available: true };
  }

  async createAnonymousAccount(
    customUsername?: string,
    profile: {
      displayName?: string;
      bio?: string;
      email?: string;
      password?: string;
    } = {},
  ) {
    const requested = customUsername?.trim() || undefined;
    let username = requested;

    if (!username) {
      username = generateRandomUsername();
    } else {
      if (!AuthService.USERNAME_RE.test(username)) {
        throw Object.assign(
          new Error(
            "Use 3-30 letters, numbers or underscores for your username",
          ),
          { status: 400 },
        );
      }
      if (
        AuthService.RESERVED.has(username.toLowerCase()) ||
        (await this.isTaken(username))
      ) {
        throw Object.assign(new Error("That username is already taken"), {
          status: 409,
        });
      }
    }

    const displayName = profile.displayName?.trim().slice(0, 50) || null;
    const bio = profile.bio?.trim().slice(0, 160) || null;

    const password = profile.password ?? generateRandomPassword();
    const hashedPassword = await hashPassword(password);
    const recoveryToken = generateRecoveryToken();
    const recoveryTokenHash = hashRecoveryToken(recoveryToken);

    const user = await prisma.user.create({
      data: {
        username,
        displayName,
        bio,
        email: profile.email?.trim().toLowerCase() || null,
        password: hashedPassword,
        recoveryTokenHash,
        karma: 0,
      },
      select: {
        id: true,
        username: true,
        displayName: true,
        avatarUrl: true,
        bio: true,
        karma: true,
        createdAt: true,
      },
    });

    const qrData = generateQRCodeData(recoveryToken, username);
    const qrCode = await QRCode.toDataURL(qrData);

    const accessToken = generateAccessToken({
      userId: user.id,
      username: user.username,
    });
    const refreshToken = generateRefreshToken({
      userId: user.id,
      username: user.username,
    });

    await prisma.refreshToken.create({
      data: {
        token: refreshToken,
        userId: user.id,
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), // 30 days
      },
    });

    return {
      user,
      password,
      recoveryToken,
      recoveryTokenQR: qrCode,
      accessToken,
      refreshToken,
    };
  }

  /** Finds an account by username or, when [identifier] has an @, by email. */
  private async findByIdentifier(identifier: string) {
    const id = (identifier || "").trim();
    if (!id) return null;
    const select = {
      id: true,
      username: true,
      displayName: true,
      avatarUrl: true,
      bio: true,
      password: true,
      karma: true,
      createdAt: true,
      isBanned: true,
      email: true,
      emailVerifiedAt: true,
      emailVerifyBy: true,
    } as const;
    if (id.includes("@")) {
      const matches = await prisma.user.findMany({
        where: { email: { equals: id, mode: "insensitive" } },
        select,
        take: 2,
      });
      // Old accounts could share an address; signing in by email is only safe when it is unambiguous.
      if (matches.length > 1) throw httpError(400, "More than one account uses that email. Sign in with your username.");
      return matches[0] ?? null;
    }
    return (
      (await prisma.user.findUnique({ where: { username: id }, select })) ??
      (await prisma.user.findFirst({ where: { username: { equals: id, mode: "insensitive" } }, select }))
    );
  }

  /**
   * New account with an email. Nothing is signed in: a code goes to the address and the account is usable once it
   * is entered. Registering again with the same email before verifying simply resumes the same pending account.
   */
  async registerWithEmail(
    input: { username: string; email: string; password: string; displayName?: string; dateOfBirth: Date },
    ctx: RequestContext,
  ) {
    const username = input.username.trim();
    const email = normalizeEmail(input.email);
    if (!isValidEmail(email)) throw httpError(400, "Enter a valid email address");
    if (!AuthService.USERNAME_RE.test(username)) {
      throw httpError(400, "Use 3-30 letters, numbers or underscores for your username");
    }
    if (AuthService.RESERVED.has(username.toLowerCase())) throw httpError(409, "That username is already taken");

    const isPending = (u: { emailVerifiedAt: Date | null; emailVerifyBy: Date | null }) =>
      !u.emailVerifiedAt && u.emailVerifyBy?.getTime() === NO_GRACE.getTime();

    const byEmail = await prisma.user.findFirst({
      where: { email: { equals: email, mode: "insensitive" } },
      select: { id: true, username: true, emailVerifiedAt: true, emailVerifyBy: true },
    });
    if (byEmail && !isPending(byEmail)) {
      throw httpError(409, "That email is already registered. Sign in instead.");
    }
    const byName = await prisma.user.findFirst({
      where: { username: { equals: username, mode: "insensitive" } },
      select: { id: true },
    });
    if (byName && byName.id !== byEmail?.id) throw httpError(409, "That username is already taken");

    const displayName = input.displayName?.trim().slice(0, 50) || null;
    const hashed = await hashPassword(input.password);
    const select = { id: true, username: true, displayName: true } as const;
    const user = byEmail
      ? await prisma.user.update({
          where: { id: byEmail.id },
          data: { username, displayName, password: hashed, dateOfBirth: input.dateOfBirth, dateOfBirthSetAt: new Date() },
          select,
        })
      : await prisma.user.create({
          data: {
            username,
            displayName,
            email,
            password: hashed,
            dateOfBirth: input.dateOfBirth,
            dateOfBirthSetAt: new Date(),
            emailVerifyBy: NO_GRACE,
            karma: 0,
          },
          select,
        });

    const sent = await emailVerification.issue(user.id, email, "SIGNUP", ctx, user.displayName ?? user.username);
    return { requiresVerification: true, username: user.username, ...sent };
  }

  /** The code for an unverified account, resent to the address it already has. Quiet about unknown accounts. */
  async resendCode(identifier: string, ctx: RequestContext) {
    const user = await this.findByIdentifier(identifier);
    if (!user || user.emailVerifiedAt || !user.email) {
      return { sent: false };
    }
    const sent = await emailVerification.issue(user.id, user.email, "RESEND", ctx, user.displayName ?? user.username);
    return { sent: true, ...sent };
  }

  /**
   * For an old account with no email that can no longer sign in: proves who they are with the password, then
   * sends a code to the address they give.
   */
  async addEmailBeforeSignIn(identifier: string, password: string, rawEmail: string, ctx: RequestContext) {
    const user = await this.findByIdentifier(identifier);
    if (!user || !(await comparePassword(password, user.password!))) throw httpError(401, "Invalid credentials");
    if (user.isBanned) throw httpError(403, "Account is banned");
    if (user.emailVerifiedAt) throw httpError(400, "That account's email is already verified");
    const email = normalizeEmail(rawEmail);
    if (!isValidEmail(email)) throw httpError(400, "Enter a valid email address");
    const owner = await prisma.user.findFirst({
      where: { id: { not: user.id }, email: { equals: email, mode: "insensitive" } },
      select: { id: true },
    });
    if (owner) throw httpError(409, "That email is already used by another account");
    return emailVerification.issue(user.id, email, user.email ? "CHANGE_EMAIL" : "ADD_EMAIL", ctx, user.displayName ?? user.username);
  }

  /**
   * Enters the code of an account that isn't signed in. A brand-new sign-up is signed in straight away; anyone
   * else (an old account past its grace) is told it is verified and signs in again with their password.
   */
  async verifyEmailCode(identifier: string, code: string, ctx: RequestContext) {
    const user = await this.findByIdentifier(identifier);
    if (!user) throw httpError(400, "That code isn't right");
    if (user.isBanned) throw httpError(403, "Account is banned");
    const freshSignup = !user.emailVerifiedAt && user.emailVerifyBy?.getTime() === NO_GRACE.getTime();
    await emailVerification.verify(user.id, code, ctx);
    if (!freshSignup) return { verified: true };

    const session = await this.startSession(user.id, user.username, false);
    const { password: _p, isBanned: _b, emailVerifyBy: _v, emailVerifiedAt: _e, ...safe } = user;
    return { verified: true, user: { ...safe, emailVerified: true }, ...session };
  }

  /** Signed-in: send a code to [email] (a new address, or the one on file when omitted). */
  async requestEmailCode(userId: string, rawEmail: string | undefined, ctx: RequestContext) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, username: true, displayName: true, email: true, emailVerifiedAt: true },
    });
    if (!user) throw httpError(404, "User not found");
    const email = rawEmail ? normalizeEmail(rawEmail) : user.email ? normalizeEmail(user.email) : "";
    if (!isValidEmail(email)) throw httpError(400, "Enter a valid email address");
    if (user.emailVerifiedAt && user.email && normalizeEmail(user.email) === email) {
      throw httpError(400, "That email is already verified");
    }
    const owner = await prisma.user.findFirst({
      where: { id: { not: userId }, email: { equals: email, mode: "insensitive" } },
      select: { id: true },
    });
    if (owner) throw httpError(409, "That email is already used by another account");
    const purpose = !user.email ? "ADD_EMAIL" : normalizeEmail(user.email) === email ? "RESEND" : "CHANGE_EMAIL";
    return emailVerification.issue(user.id, email, purpose, ctx, user.displayName ?? user.username);
  }

  /** Signed-in: enter the code from [requestEmailCode]. */
  async confirmEmailCode(userId: string, code: string, ctx: RequestContext) {
    await emailVerification.verify(userId, code, ctx);
    return this.getProfile(userId);
  }

  private async startSession(userId: string, username: string, rememberMe: boolean) {
    const accessToken = generateAccessToken({ userId, username });
    const refreshToken = generateRefreshToken({ userId, username });
    await prisma.refreshToken.create({
      data: {
        token: refreshToken,
        userId,
        expiresAt: new Date(Date.now() + (rememberMe ? 30 : 7) * 24 * 60 * 60 * 1000),
      },
    });
    return { accessToken, refreshToken };
  }

  /** [identifier] is a username or an email address. */
  async login(identifier: string, password: string, rememberMe: boolean = false, ctx?: RequestContext) {
    const user = await this.findByIdentifier(identifier);

    if (!user) {
      throw new Error("Invalid credentials");
    }

    if (user.isBanned) {
      throw new Error("Account is banned");
    }

    const isPasswordValid = await comparePassword(password, user.password!);
    if (!isPasswordValid) {
      throw new Error("Invalid credentials");
    }

    // Only someone who knows the password learns that the email still needs verifying.
    const verification = verificationState(user);
    if (verification.blocked) {
      let sent: Awaited<ReturnType<typeof emailVerification.issue>> | null = null;
      if (user.email && ctx) {
        sent = await emailVerification
          .issue(user.id, user.email, "LOGIN", ctx, user.displayName ?? user.username)
          .catch(() => null);
      }
      throw httpError(
        403,
        user.email ? "Verify your email to sign in. We sent you a code." : "Add and verify an email address to keep using your account.",
        {
          code: "EMAIL_NOT_VERIFIED",
          data: { username: user.username, email: user.email ? maskEmail(user.email) : null, hasEmail: !!user.email, codeSent: !!sent, ...sent },
        },
      );
    }

    const session = await this.startSession(user.id, user.username, rememberMe);
    const { password: _, emailVerifiedAt: _a, emailVerifyBy: _b, email: _c, ...rest } = user;

    return {
      user: { ...rest, email: user.email, emailVerified: verification.verified },
      ...session,
      emailVerification: verification,
    };
  }

  /**
   * Google Sign-In via Firebase. The client signs in to Firebase with its Google
   * credential and sends the resulting Firebase ID token here.
   */
  async signInWithGoogle(idToken: string) {
    let decoded;
    try {
      decoded = await getAuth(getFirebaseAdmin()).verifyIdToken(idToken, true);
    } catch (e: any) {
      const err: any = new Error(
        e?.message?.includes("service account")
          ? "Google sign-in is not configured on the server"
          : "Invalid or expired Google sign-in token",
      );
      err.status = e?.message?.includes("service account") ? 500 : 401;
      throw err;
    }
    if (decoded.firebase?.sign_in_provider !== "google.com") {
      const err: any = new Error("Token was not issued for Google sign-in");
      err.status = 401;
      throw err;
    }

    const select = {
      id: true,
      username: true,
      displayName: true,
      avatarUrl: true,
      bio: true,
      karma: true,
      createdAt: true,
      isBanned: true,
    } as const;
    let user = await prisma.user.findUnique({
      where: { firebaseUid: decoded.uid },
      select,
    });
    const isNewUser = !user;

    if (!user) {
      const username = await this.uniqueUsernameFrom(
        decoded.email ?? decoded.name ?? "lambrk",
      );
      user = await prisma.user.create({
        data: {
          username,
          displayName: decoded.name?.trim().slice(0, 50) || null,
          avatarUrl:
            typeof decoded.picture === "string" &&
            decoded.picture.startsWith("https://")
              ? decoded.picture
              : null,
          // Google users never use a password; store an unguessable hash so the column stays non-null.
          password: await hashPassword(generateRandomPassword()),
          firebaseUid: decoded.uid,
          email: decoded.email ?? null,
          // Google has already checked the address.
          emailVerifiedAt: decoded.email && decoded.email_verified ? new Date() : null,
          emailVerifyBy: decoded.email && decoded.email_verified ? null : graceEndsAtFromNow(),
          karma: 0,
        },
        select,
      });
    }

    if (user.isBanned) {
      const err: any = new Error("Account is banned");
      err.status = 403;
      throw err;
    }

    const accessToken = generateAccessToken({
      userId: user.id,
      username: user.username,
    });
    const refreshToken = generateRefreshToken({
      userId: user.id,
      username: user.username,
    });
    await prisma.refreshToken.create({
      data: {
        token: refreshToken,
        userId: user.id,
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      },
    });

    const { isBanned: _, ...safeUser } = user;
    return { user: safeUser, accessToken, refreshToken, isNewUser };
  }

  private async uniqueUsernameFrom(seed: string): Promise<string> {
    const base =
      (seed.split("@")[0] || "lambrk")
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, "")
        .slice(0, 16) || "lambrk";
    const padded = base.length < 3 ? `${base}user` : base;
    for (let i = 0; i < 6; i++) {
      const candidate =
        i === 0
          ? padded
          : `${padded}${Math.floor(1000 + Math.random() * 9000)}`;
      if (
        !(await this.isTaken(candidate)) &&
        !AuthService.RESERVED.has(candidate)
      )
        return candidate;
    }
    return generateRandomUsername();
  }

  async logout(refreshToken: string) {
    await prisma.refreshToken.deleteMany({
      where: { token: refreshToken },
    });
  }

  async recoverAccount(
    username: string,
    recoveryToken: string,
    newPassword: string,
  ) {
    const user = await prisma.user.findUnique({
      where: { username },
      select: {
        id: true,
        username: true,
        recoveryTokenHash: true,
        isBanned: true,
      },
    });

    if (!user) {
      throw new Error("User not found");
    }

    if (user.isBanned) {
      throw new Error("Account is banned");
    }

    const hashedRecoveryToken = hashRecoveryToken(recoveryToken);
    if (hashedRecoveryToken !== user.recoveryTokenHash) {
      throw new Error("Invalid recovery token");
    }

    const hashedNewPassword = await hashPassword(newPassword);
    const newRecoveryToken = generateRecoveryToken();
    const newRecoveryTokenHash = hashRecoveryToken(newRecoveryToken);

    await prisma.user.update({
      where: { id: user.id },
      data: {
        password: hashedNewPassword,
        recoveryTokenHash: newRecoveryTokenHash,
      },
    });

    const qrData = generateQRCodeData(newRecoveryToken, username);
    const qrCode = await QRCode.toDataURL(qrData);

    const accessToken = generateAccessToken({
      userId: user.id,
      username: user.username,
    });
    const refreshToken = generateRefreshToken({
      userId: user.id,
      username: user.username,
    });

    await prisma.refreshToken.create({
      data: {
        token: refreshToken,
        userId: user.id,
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      },
    });

    return {
      newRecoveryToken,
      recoveryTokenQR: qrCode,
      accessToken,
      refreshToken,
    };
  }

  async regenerateRecoveryToken(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        username: true,
        isBanned: true,
      },
    });

    if (!user) {
      throw new Error("User not found");
    }

    if (user.isBanned) {
      throw new Error("Account is banned");
    }

    const newRecoveryToken = generateRecoveryToken();
    const newRecoveryTokenHash = hashRecoveryToken(newRecoveryToken);

    await prisma.user.update({
      where: { id: userId },
      data: {
        recoveryTokenHash: newRecoveryTokenHash,
      },
    });

    const qrData = generateQRCodeData(newRecoveryToken, user.username);
    const qrCode = await QRCode.toDataURL(qrData);

    return {
      recoveryToken: newRecoveryToken,
      recoveryTokenQR: qrCode,
    };
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        password: true,
        isBanned: true,
      },
    });

    if (!user) {
      throw new Error("User not found");
    }

    if (user.isBanned) {
      throw new Error("Account is banned");
    }

    const isCurrentPasswordValid = await comparePassword(
      currentPassword,
      user.password!,
    );
    if (!isCurrentPasswordValid) {
      throw new Error("Current password is incorrect");
    }

    const hashedNewPassword = await hashPassword(newPassword);

    await prisma.user.update({
      where: { id: userId },
      data: {
        password: hashedNewPassword,
      },
    });
  }

  async getProfile(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        username: true,
        displayName: true,
        avatarUrl: true,
        bio: true,
        location: true,
        website: true,
        karma: true,
        createdAt: true,
        isBanned: true,
        recoveryTokenHash: true,
        email: true,
        emailVerifiedAt: true,
        emailVerifyBy: true,
      },
    });

    if (!user) {
      throw new Error("User not found");
    }

    const { recoveryTokenHash, emailVerifiedAt, emailVerifyBy, ...userProfile } = user as typeof user & {
      recoveryTokenHash?: string | null;
    };
    const verification = verificationState({ email: user.email, emailVerifiedAt, emailVerifyBy });
    return {
      ...userProfile,
      hasRecoveryToken: !!recoveryTokenHash,
      emailVerified: verification.verified,
      emailVerification: verification,
    };
  }

  async refreshAccessToken(refreshToken: string) {
    const tokenRecord = await prisma.refreshToken.findUnique({
      where: { token: refreshToken },
    });

    if (!tokenRecord) {
      throw new Error("Invalid refresh token");
    }

    if (tokenRecord.expiresAt < new Date()) {
      await prisma.refreshToken.delete({
        where: { id: tokenRecord.id },
      });
      throw new Error("Refresh token expired");
    }

    const tokenUser = await prisma.user.findUnique({
      where: { id: tokenRecord.userId },
      select: { isBanned: true, email: true, emailVerifiedAt: true, emailVerifyBy: true },
    });
    if (!tokenUser || tokenUser.isBanned) {
      throw new Error("Account is banned");
    }
    // Out of grace without a verified email: the session ends here and the next sign-in asks for the code.
    if (verificationState(tokenUser).blocked) {
      await prisma.refreshToken.delete({ where: { id: tokenRecord.id } });
      throw httpError(401, "Verify your email to keep signing in", { code: "EMAIL_NOT_VERIFIED" });
    }

    const user = await this.getProfile(tokenRecord.userId);
    const decoded = verifyRefreshToken(refreshToken);
    // The name on the account now, not the one the old token was issued with (it can be changed).
    const newAccessToken = generateAccessToken({
      userId: decoded.userId,
      username: user.username,
    });
    const newRefreshToken = generateRefreshToken({
      userId: decoded.userId,
      username: user.username,
    });

    await prisma.refreshToken.delete({
      where: { id: tokenRecord.id },
    });

    await prisma.refreshToken.create({
      data: {
        token: newRefreshToken,
        userId: tokenRecord.userId,
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      },
    });

    return {
      accessToken: newAccessToken,
      refreshToken: newRefreshToken,
      user,
    };
  }
}
