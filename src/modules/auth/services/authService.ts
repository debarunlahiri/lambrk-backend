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
import { getFirebaseAdmin } from "../config/firebase";

export class AuthService {
  /** Usernames: 3-30 letters, numbers or underscores; unique ignoring case. */
  static readonly USERNAME_RE = /^[A-Za-z0-9_]{3,30}$/;
  private static readonly RESERVED = new Set([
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

  async login(username: string, password: string, rememberMe: boolean = false) {
    const user = await prisma.user.findUnique({
      where: { username },
      select: {
        id: true,
        username: true,
        displayName: true,
        avatarUrl: true,
        bio: true,
        password: true,
        karma: true,
        createdAt: true,
        isBanned: true,
      },
    });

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

    const accessToken = generateAccessToken({
      userId: user.id,
      username: user.username,
    });
    const refreshToken = generateRefreshToken({
      userId: user.id,
      username: user.username,
    });

    const expiresAt = rememberMe
      ? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) // 30 days
      : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

    await prisma.refreshToken.create({
      data: {
        token: refreshToken,
        userId: user.id,
        expiresAt,
      },
    });

    const { password: _, ...userWithoutPassword } = user;

    return {
      user: userWithoutPassword,
      accessToken,
      refreshToken,
    };
  }

  /**
   * Google Sign-In via Firebase. The client signs in to Firebase with its Google
   * credential and sends the resulting Firebase ID token here.
   */
  async signInWithGoogle(idToken: string) {
    let decoded;
    try {
      decoded = await getFirebaseAdmin().auth().verifyIdToken(idToken, true);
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
      },
    });

    if (!user) {
      throw new Error("User not found");
    }

    const { recoveryTokenHash, ...userProfile } = user as typeof user & {
      recoveryTokenHash?: string | null;
    };
    return { ...userProfile, hasRecoveryToken: !!recoveryTokenHash };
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
      select: { isBanned: true },
    });
    if (!tokenUser || tokenUser.isBanned) {
      throw new Error("Account is banned");
    }

    const user = await this.getProfile(tokenRecord.userId);
    const decoded = verifyRefreshToken(refreshToken);
    const newAccessToken = generateAccessToken({
      userId: decoded.userId,
      username: decoded.username,
    });
    const newRefreshToken = generateRefreshToken({
      userId: decoded.userId,
      username: decoded.username,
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
