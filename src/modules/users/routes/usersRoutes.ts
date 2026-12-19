import { Router } from "express";
import multer from "multer";
import fs from "fs";
import { v4 as uuidv4 } from "uuid";
import { TMP_DIR } from "../../../config/storage";
import {
  authenticate,
  optionalAuthenticate,
} from "../../../middleware/authenticate";
import {
  getProfile,
  updateMe,
  uploadAvatar,
  uploadCover,
  follow,
  unfollow,
  getFollowers,
  getFollowing,
  getPrivacy,
  updatePrivacy,
  getFollowRequests,
  answerFollowRequest,
  restrict,
  reportUser,
  getRestrictions,
} from "../controllers/usersController";

const router = Router();

// Streamed to disk; the controller resizes it with sharp and removes the temp file.
const image = multer({
  storage: multer.diskStorage({
    destination: TMP_DIR,
    filename: (_req, _file, cb) => cb(null, uuidv4()),
  }),
  limits: { fileSize: 15 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) =>
    cb(null, /^image\/(jpeg|png|webp|heic|heif)$/.test(file.mimetype)),
}).single("image");
const cleanup: import("express").RequestHandler = (req, res, next) => {
  res.on("close", () => {
    if (req.file) fs.rm(req.file.path, { force: true }, () => {});
  });
  next();
};

router.patch("/me", authenticate, updateMe);
router.get("/me/restrictions", authenticate, getRestrictions);
router.put("/:id/restriction", authenticate, restrict);
router.post("/:id/report", authenticate, reportUser);
router.get("/me/privacy", authenticate, getPrivacy);
router.patch("/me/privacy", authenticate, updatePrivacy);
router.get("/me/follow-requests", authenticate, getFollowRequests);
router.post("/me/follow-requests/:userId", authenticate, answerFollowRequest);
router.put("/me/avatar", authenticate, cleanup, image, uploadAvatar);
router.put("/me/cover", authenticate, cleanup, image, uploadCover);
router.get("/:id/followers", optionalAuthenticate, getFollowers);
router.get("/:id/following", optionalAuthenticate, getFollowing);
router.post("/:id/follow", authenticate, follow);
router.delete("/:id/follow", authenticate, unfollow);
router.get("/:username", optionalAuthenticate, getProfile);

export default router;
