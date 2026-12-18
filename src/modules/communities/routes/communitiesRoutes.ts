import { Router } from "express";
import multer from "multer";
import fs from "fs";
import { v4 as uuidv4 } from "uuid";
import { TMP_DIR } from "../../../config/storage";
import {
  createCommunity,
  getCommunityByName,
  listCommunities,
  banUserFromCommunity,
  joinCommunity,
  leaveCommunity,
  updateCommunity,
  uploadIcon,
  uploadBanner,
  recommendedCommunities,
} from "../controllers/communitiesController";
import { authenticate, optionalAuthenticate } from "../../../middleware/authenticate";

const router = Router();

// Streamed to disk; the service resizes it with sharp and the temp file is removed afterwards.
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

router.post("/", authenticate, createCommunity);
router.get("/recommended", authenticate, recommendedCommunities);
router.get("/:name", optionalAuthenticate, getCommunityByName);
router.get("/", optionalAuthenticate, listCommunities);
router.patch("/:id", authenticate, updateCommunity);
router.put("/:id/icon", authenticate, cleanup, image, uploadIcon);
router.put("/:id/banner", authenticate, cleanup, image, uploadBanner);
router.post("/:id/subscribe", authenticate, joinCommunity);
router.post("/:id/unsubscribe", authenticate, leaveCommunity);
router.post("/:id/ban", authenticate, banUserFromCommunity);

export default router;
