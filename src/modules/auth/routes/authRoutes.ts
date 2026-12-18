import { Router } from "express";
import {
  registerAccount,
  login,
  logout,
  recoverAccount,
  regenerateRecoveryToken,
  getProfile,
  changePassword,
  refreshToken,
  googleSignIn,
  checkUsername,
  verifyEmail,
  resendEmailCode,
  requestEmailCode,
  confirmEmailCode,
  signupDisabled,
  addEmailBeforeSignIn,
} from "../controllers/authController";
import { authenticate } from "../../../middleware/authenticate";

const router = Router();

router.get("/username-available", checkUsername);
router.post("/signup", signupDisabled);
router.post("/verify-email", verifyEmail);
router.post("/resend-code", resendEmailCode);
router.post("/add-email", addEmailBeforeSignIn);
router.post("/email/request-code", authenticate, requestEmailCode);
router.post("/email/verify", authenticate, confirmEmailCode);
router.post("/register", registerAccount);
router.post("/login", login);
router.post("/google", googleSignIn);
router.post("/logout", authenticate, logout);
router.post("/recover", recoverAccount);
router.post("/regenerate-token", authenticate, regenerateRecoveryToken);
router.post("/change-password", authenticate, changePassword);
router.post("/refresh-token", refreshToken);
router.get("/profile", authenticate, getProfile);

export default router;
