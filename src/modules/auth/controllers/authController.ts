import { isThrowawayEmail } from "../../../utils/throwawayEmail";
import { isAdult, MINIMUM_AGE, parseBirthDate } from "../../../utils/age";
import { Request, Response } from "express";
import { apiError } from "../../../utils/apiError";
import { AuthService } from "../services/authService";
import { contextOf, isValidEmail, normalizeEmail } from "../services/emailVerificationService";

const authService = new AuthService();

/** Error reply that also carries the machine-readable bits the apps act on (code, attemptsLeft, ...). */
const fail = (res: Response, error: any, status: number, fallback: string) => {
  const failure = apiError(error, status, fallback);
  const extra: Record<string, unknown> = {};
  for (const key of ["code", "data", "attemptsLeft", "retryAfterSeconds"]) {
    if (error && error[key] !== undefined) extra[key] = error[key];
  }
  if (typeof extra.retryAfterSeconds === "number") res.setHeader("Retry-After", String(extra.retryAfterSeconds));
  res.status(failure.status).json({ success: false, error: failure.message, ...extra });
};

/**
 * Registration with an email and a password. Nobody is signed in by it: a six-digit code is emailed, and
 * POST /verify-email with that code finishes the sign-up.
 */
export const registerAccount = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const { username, email, password, displayName, dateOfBirth } = req.body;

    // Checked first, so nothing about a child is stored.
    const birth = parseBirthDate(dateOfBirth);
    if (!birth) {
      res.status(400).json({ success: false, code: "DOB_REQUIRED", error: "Enter your date of birth. Update the app if you don't see where." });
      return;
    }
    if (!isAdult(birth)) {
      res.status(403).json({ success: false, code: "UNDERAGE", error: `You must be at least ${MINIMUM_AGE} to use Lambrk.` });
      return;
    }

    if (typeof username !== "string" || !username.trim()) {
      res.status(400).json({ success: false, error: "Username is required" });
      return;
    }
    if (
      typeof password !== "string" ||
      password.length < 8 ||
      Buffer.byteLength(password, "utf8") > 72
    ) {
      res.status(400).json({
        success: false,
        error: "Password must have at least 8 characters and at most 72 bytes",
      });
      return;
    }
    if (typeof email !== "string" || !isValidEmail(normalizeEmail(email))) {
      res.status(400).json({ success: false, error: "Enter a valid email address" });
      return;
    }
    if (isThrowawayEmail(email)) {
      res.status(400).json({ success: false, error: "Please use a permanent email address." });
      return;
    }
    if (displayName !== undefined && typeof displayName !== "string") {
      res.status(400).json({ success: false, error: "Display name must be text" });
      return;
    }

    const data = await authService.registerWithEmail(
      { username, email, password, displayName, dateOfBirth: birth },
      contextOf(req),
    );

    res.status(201).json({
      success: true,
      message: "We sent a verification code to your email.",
      data,
    });
  } catch (error: any) {
    fail(res, error, 500, "Failed to create account");
  }
};

export const verifyEmail = async (req: Request, res: Response): Promise<void> => {
  try {
    const { identifier, username, email, code } = req.body;
    const who = identifier ?? username ?? email;
    if (typeof who !== "string" || !who.trim() || typeof code !== "string") {
      res.status(400).json({ success: false, error: "Account and code are required" });
      return;
    }
    const data = await authService.verifyEmailCode(who, code, contextOf(req));
    res.json({ success: true, message: "Email verified", data });
  } catch (error: any) {
    fail(res, error, 400, "Could not verify the code");
  }
};

export const resendEmailCode = async (req: Request, res: Response): Promise<void> => {
  try {
    const { identifier, username, email } = req.body;
    const who = identifier ?? username ?? email;
    if (typeof who !== "string" || !who.trim()) {
      res.status(400).json({ success: false, error: "Account is required" });
      return;
    }
    const data = await authService.resendCode(who, contextOf(req));
    res.json({ success: true, message: "If that account needs verifying, a new code is on its way.", data });
  } catch (error: any) {
    fail(res, error, 400, "Could not send a code");
  }
};

export const addEmailBeforeSignIn = async (req: Request, res: Response): Promise<void> => {
  try {
    const { identifier, username, password, email } = req.body;
    const who = identifier ?? username;
    if (typeof who !== "string" || typeof password !== "string" || typeof email !== "string") {
      res.status(400).json({ success: false, error: "Account, password and email are required" });
      return;
    }
    const data = await authService.addEmailBeforeSignIn(who, password, email, contextOf(req));
    res.json({ success: true, message: "We sent a verification code to your email.", data });
  } catch (error: any) {
    fail(res, error, 400, "Could not send a code");
  }
};

/** Signed in: ask for a code for a new or existing address. */
export const requestEmailCode = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = (req as any).user?.userId;
    const email = req.body?.email;
    if (email !== undefined && typeof email !== "string") {
      res.status(400).json({ success: false, error: "Enter a valid email address" });
      return;
    }
    const data = await authService.requestEmailCode(userId, email, contextOf(req));
    res.json({ success: true, message: "We sent a verification code to your email.", data });
  } catch (error: any) {
    fail(res, error, 400, "Could not send a code");
  }
};

/** Signed in: confirm the code. Replies with the refreshed profile. */
export const confirmEmailCode = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = (req as any).user?.userId;
    const code = req.body?.code;
    if (typeof code !== "string") {
      res.status(400).json({ success: false, error: "Code is required" });
      return;
    }
    const user = await authService.confirmEmailCode(userId, code, contextOf(req));
    res.json({ success: true, message: "Email verified", data: { user } });
  } catch (error: any) {
    fail(res, error, 400, "Could not verify the code");
  }
};

/** Anonymous, generated-credential accounts are gone: every account has a verified email. */
export const signupDisabled = (_req: Request, res: Response): void => {
  res.status(410).json({
    success: false,
    error: "Create your account with an email address instead.",
    code: "EMAIL_REQUIRED",
  });
};

export const createAnonymousAccount = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const { customUsername, displayName, bio } = req.body;
    const result = await authService.createAnonymousAccount(customUsername, {
      displayName,
      bio,
    });

    res.status(201).json({
      success: true,
      message:
        "Anonymous account created successfully. SAVE YOUR RECOVERY TOKEN - it will only be shown once!",
      data: result,
    });
  } catch (error: any) {
    res.status(apiError(error, 500, "Failed to create account").status).json({
      success: false,
      error: apiError(error, 500, "Failed to create account").message,
    });
  }
};

export const login = async (req: Request, res: Response): Promise<void> => {
  try {
    const { identifier, username, email, password, rememberMe } = req.body;
    const who = identifier ?? username ?? email;

    if (typeof who !== "string" || !who.trim() || typeof password !== "string" || !password) {
      res.status(400).json({
        success: false,
        error: "Username or email, and password are required",
      });
      return;
    }

    const result = await authService.login(who, password, rememberMe, contextOf(req));

    res.status(200).json({
      success: true,
      message: "Login successful",
      data: result,
    });
  } catch (error: any) {
    fail(res, error, 401, "Login failed");
  }
};

export const logout = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = (req as any).user?.userId;
    const { refreshToken } = req.body;

    if (refreshToken) {
      await authService.logout(refreshToken);
    }

    res.status(200).json({
      success: true,
      message: "Logout successful",
    });
  } catch (error: any) {
    res.status(apiError(error, 500, "Logout failed").status).json({
      success: false,
      error: apiError(error, 500, "Logout failed").message,
    });
  }
};

export const recoverAccount = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const { username, recoveryToken, newPassword } = req.body;

    if (!username || !recoveryToken || !newPassword) {
      res.status(400).json({
        success: false,
        error: "Username, recovery token, and new password are required",
      });
      return;
    }

    if (newPassword.length < 8) {
      res.status(400).json({
        success: false,
        error: "Password must be at least 8 characters long",
      });
      return;
    }

    const result = await authService.recoverAccount(
      username,
      recoveryToken,
      newPassword,
    );

    res.status(200).json({
      success: true,
      message:
        "Account recovered successfully. Recovery token has been invalidated.",
      data: result,
    });
  } catch (error: any) {
    res.status(apiError(error, 400, "Account recovery failed").status).json({
      success: false,
      error: apiError(error, 400, "Account recovery failed").message,
    });
  }
};

export const regenerateRecoveryToken = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const userId = (req as any).user?.userId;

    if (!userId) {
      res.status(401).json({
        success: false,
        error: "Unauthorized",
      });
      return;
    }

    const result = await authService.regenerateRecoveryToken(userId);

    res.status(200).json({
      success: true,
      message:
        "New recovery token generated. SAVE IT - it will only be shown once!",
      data: result,
    });
  } catch (error: any) {
    res
      .status(
        apiError(error, 500, "Failed to regenerate recovery token").status,
      )
      .json({
        success: false,
        error: apiError(error, 500, "Failed to regenerate recovery token")
          .message,
      });
  }
};

export const changePassword = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const userId = (req as any).user?.userId;
    const { currentPassword, newPassword } = req.body;

    if (!userId) {
      res.status(401).json({
        success: false,
        error: "Unauthorized",
      });
      return;
    }

    if (!currentPassword || !newPassword) {
      res.status(400).json({
        success: false,
        error: "Current password and new password are required",
      });
      return;
    }

    if (newPassword.length < 8) {
      res.status(400).json({
        success: false,
        error: "New password must be at least 8 characters long",
      });
      return;
    }

    await authService.changePassword(userId, currentPassword, newPassword);

    res.status(200).json({
      success: true,
      message: "Password changed successfully",
    });
  } catch (error: any) {
    res.status(apiError(error, 400, "Failed to change password").status).json({
      success: false,
      error: apiError(error, 400, "Failed to change password").message,
    });
  }
};

export const getProfile = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const userId = (req as any).user?.userId;

    if (!userId) {
      res.status(401).json({
        success: false,
        error: "Unauthorized",
      });
      return;
    }

    const user = await authService.getProfile(userId);

    res.status(200).json({
      success: true,
      data: { user },
    });
  } catch (error: any) {
    res.status(apiError(error, 500, "Failed to get profile").status).json({
      success: false,
      error: apiError(error, 500, "Failed to get profile").message,
    });
  }
};

export const refreshToken = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const { refreshToken } = req.body;

    if (!refreshToken) {
      res.status(400).json({
        success: false,
        error: "Refresh token is required",
      });
      return;
    }

    const result = await authService.refreshAccessToken(refreshToken);

    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error: any) {
    res.status(apiError(error, 401, "Failed to refresh token").status).json({
      success: false,
      error: apiError(error, 401, "Failed to refresh token").message,
    });
  }
};

export const googleSignIn = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const { idToken } = req.body;
    if (!idToken || typeof idToken !== "string") {
      res.status(400).json({ success: false, error: "idToken is required" });
      return;
    }
    const result = await authService.signInWithGoogle(idToken);
    res.status(result.isNewUser ? 201 : 200).json({
      success: true,
      message: result.isNewUser
        ? "Account created with Google"
        : "Login successful",
      data: result,
    });
  } catch (error: any) {
    res
      .status(apiError(error, 401, "Google sign-in failed").status)
      .json({
        success: false,
        error: apiError(error, 401, "Google sign-in failed").message,
      });
  }
};

export const checkUsername = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const data = await authService.checkUsername(
      String(req.query.username ?? ""),
    );
    res.json({ success: true, data });
  } catch (error: any) {
    res
      .status(apiError(error, 500, "Could not check that username").status)
      .json({
        success: false,
        error: apiError(error, 500, "Could not check that username").message,
      });
  }
};
