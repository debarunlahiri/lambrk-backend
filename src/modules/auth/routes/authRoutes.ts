import { Router } from "express";
import {
  createAnonymousAccount,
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
} from "../controllers/authController";
import { authenticate } from "../../../middleware/authenticate";

const router = Router();

router.get("/username-available", checkUsername);
router.post("/signup", createAnonymousAccount);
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
