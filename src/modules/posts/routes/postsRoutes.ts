import { postFeedback } from "../controllers/feedbackController";
import { Router } from "express";
import multer from "multer";
import fs from "fs";
import { v4 as uuidv4 } from "uuid";
import { TMP_DIR } from "../../../config/storage";
import {
  createPost,
  getCategories,
  getFeed,
  getPostById,
  deletePost,
  getTrendingPosts,
  recordWatch,
  markNotInterested,
} from "../controllers/postsController";
import {
  authenticate,
  optionalAuthenticate,
} from "../../../middleware/authenticate";

const router = Router();

const IMAGE_TYPES = /^image\/(jpeg|png|gif|webp|heic|heif)$/;
const VIDEO_TYPES = /^video\/(mp4|quicktime|webm|3gpp|x-matroska|x-m4v)$/;

/** "image" = photo, GIF or a video's cover frame; "video" = the clip itself (up to 100 MB). */
// Streamed to disk: a 100 MB video must never sit in RAM (the server runs in 512 MB).
const upload = multer({
  storage: multer.diskStorage({
    destination: TMP_DIR,
    filename: (_req, _file, cb) => cb(null, uuidv4()),
  }),
  limits: { fileSize: 100 * 1024 * 1024, files: 20 },
  fileFilter: (_req, file, cb) => {
    const ok =
      file.fieldname === "video"
        ? VIDEO_TYPES.test(file.mimetype)
        : file.fieldname === "extras"
          ? VIDEO_TYPES.test(file.mimetype) || IMAGE_TYPES.test(file.mimetype)
          : IMAGE_TYPES.test(file.mimetype);
    cb(null, ok);
  },
});

/** Deletes whatever is left of the temp upload files once the response is done (moved files are already gone). */
const cleanupTemp: import("express").RequestHandler = (req, res, next) => {
  res.on("close", () => {
    const files = Object.values(
      (req.files || {}) as Record<string, Express.Multer.File[]>,
    ).flat();
    for (const f of files) fs.rm(f.path, { force: true }, () => {});
  });
  next();
};

router.post(
  "/",
  authenticate,
  cleanupTemp,
  upload.fields([
    { name: "image", maxCount: 1 },
    { name: "video", maxCount: 1 },
    // Files two to ten of a post, and the cover frames of the videos among them.
    { name: "extras", maxCount: 9 },
    { name: "covers", maxCount: 9 },
  ]),
  createPost,
);
// Ahead of "/:id", which would otherwise take it for a post.
router.get("/categories", getCategories);
router.get("/feed", optionalAuthenticate, getFeed);
router.get("/trending", optionalAuthenticate, getTrendingPosts);
router.get("/:id", optionalAuthenticate, getPostById);
router.delete("/:id", authenticate, deletePost);
router.post("/:id/watch", authenticate, recordWatch);
router.post("/:id/not-interested", authenticate, markNotInterested);
router.post("/:id/feedback", authenticate, postFeedback);

export default router;
