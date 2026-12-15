import { Router, Request, Response } from "express";
import multer from "multer";
import fs from "fs";
import sharp from "sharp";
import { v4 as uuidv4 } from "uuid";
import { prisma } from "../../config/prisma";
import {
  TMP_DIR,
  UPLOAD_DIR,
  saveUpload,
  moveUpload,
} from "../../config/storage";
import {
  authenticate,
  AuthenticatedRequest,
} from "../../middleware/authenticate";
import { apiError } from "../../utils/apiError";
import path from "path";

const router = Router();
const DAY_MS = 24 * 60 * 60 * 1000;
/** Keep in step with StoryLimits in the Android app. */
const MAX_ACTIVE_STORIES = 10;
const MAX_VIDEO_MS = 31_000; // 30 seconds, plus the moment cameras take to stop
const IMAGE_TYPES = /^image\/(jpeg|png|gif|webp|heic|heif)$/;
const VIDEO_TYPES = /^video\/(mp4|quicktime|webm|3gpp|x-matroska|x-m4v)$/;

// Streamed to disk, never held in RAM (512 MB server).
const upload = multer({
  storage: multer.diskStorage({
    destination: TMP_DIR,
    filename: (_req, _file, cb) => cb(null, uuidv4()),
  }),
  limits: { fileSize: 60 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) =>
    cb(
      null,
      file.fieldname === "video"
        ? VIDEO_TYPES.test(file.mimetype)
        : IMAGE_TYPES.test(file.mimetype),
    ),
});

const cleanupTemp: import("express").RequestHandler = (req, res, next) => {
  res.on("close", () => {
    const files = Object.values(
      (req.files || {}) as Record<string, Express.Multer.File[]>,
    ).flat();
    for (const f of files) fs.rm(f.path, { force: true }, () => {});
  });
  next();
};

const fail = (status: number, message: string) =>
  Object.assign(new Error(message), { status });
const send = (res: Response, e: unknown) => {
  const err = apiError(e);
  res.status(err.status).json({ success: false, error: err.message });
};
const userSelect = {
  id: true,
  username: true,
  displayName: true,
  avatarUrl: true,
} as const;

/** Active (not expired) stories only. */
const live = () => ({ expiresAt: { gt: new Date() } });

/** Tray: me first, then people I follow who have an active story. Unseen ones come first. */
router.get("/", authenticate, async (req: Request, res: Response) => {
  try {
    const me = (req as AuthenticatedRequest).user!.userId;
    const follows = await prisma.follow.findMany({
      where: { followerId: me },
      select: { followingId: true },
      take: 500,
    });
    const ids = [me, ...follows.map((f) => f.followingId)];
    const stories = await prisma.story.findMany({
      where: { userId: { in: ids }, ...live() },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        userId: true,
        createdAt: true,
        user: { select: userSelect },
        views: { where: { viewerId: me }, select: { id: true } },
      },
      take: 1000,
    });
    const byUser = new Map<
      string,
      { user: any; count: number; hasUnseen: boolean; latestAt: Date }
    >();
    for (const s of stories) {
      const row = byUser.get(s.userId) ?? {
        user: s.user,
        count: 0,
        hasUnseen: false,
        latestAt: s.createdAt,
      };
      row.count += 1;
      if (s.views.length === 0) row.hasUnseen = true;
      row.latestAt = s.createdAt;
      byUser.set(s.userId, row);
    }
    const items = [...byUser.values()].sort((a, b) => {
      if (a.user.id === me) return -1;
      if (b.user.id === me) return 1;
      if (a.hasUnseen !== b.hasUnseen) return a.hasUnseen ? -1 : 1;
      return b.latestAt.getTime() - a.latestAt.getTime();
    });
    res.json({
      success: true,
      data: {
        items: items.map((r) => ({
          user: r.user,
          storyCount: r.count,
          hasUnseen: r.hasUnseen,
          latestAt: r.latestAt,
        })),
      },
    });
  } catch (e) {
    send(res, e);
  }
});

/** All active stories of one user, oldest first. */
router.get(
  "/user/:userId",
  authenticate,
  async (req: Request, res: Response) => {
    try {
      const me = (req as AuthenticatedRequest).user!.userId;
      const rows = await prisma.story.findMany({
        where: { userId: req.params.userId, ...live() },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          mediaUrl: true,
          mediaType: true,
          caption: true,
          durationMs: true,
          createdAt: true,
          expiresAt: true,
          user: { select: userSelect },
          views: { where: { viewerId: me }, select: { id: true } },
          // Watching your own story only settles its ring; it isn't a view.
          _count: { select: { views: { where: { viewerId: { not: me } } } } },
        },
        take: 100,
      });
      const isMe = req.params.userId === me;
      res.json({
        success: true,
        data: {
          stories: rows.map(({ views, _count, ...s }) => ({
            ...s,
            seen: views.length > 0,
            viewCount: isMe ? _count.views : null,
          })),
        },
      });
    } catch (e) {
      send(res, e);
    }
  },
);

router.post(
  "/",
  authenticate,
  cleanupTemp,
  upload.fields([
    { name: "image", maxCount: 1 },
    { name: "video", maxCount: 1 },
  ]),
  async (req: Request, res: Response) => {
    try {
      const me = (req as AuthenticatedRequest).user!.userId;
      const files = (req.files || {}) as Record<string, Express.Multer.File[]>;
      const video = files.video?.[0];
      const image = files.image?.[0];
      if (!video && !image)
        throw fail(400, "Add a photo or video for your story.");

      const active = await prisma.story.count({ where: { userId: me, ...live() } });
      if (active >= MAX_ACTIVE_STORIES)
        throw fail(409, `You can have up to ${MAX_ACTIVE_STORIES} stories at a time.`);
      if (video && parseInt(String(req.body.durationMs ?? ""), 10) > MAX_VIDEO_MS)
        throw fail(400, "Story videos can be up to 30 seconds.");

      const id = uuidv4();
      let mediaUrl: string;
      let mediaType: "IMAGE" | "VIDEO";
      if (video) {
        mediaType = "VIDEO";
        mediaUrl = await moveUpload("videos", `${id}.mp4`, video.path);
      } else if (image!.mimetype === "image/gif") {
        mediaType = "IMAGE";
        mediaUrl = await moveUpload("images", `${id}.gif`, image!.path);
      } else {
        mediaType = "IMAGE";
        const buf = await sharp(image!.path)
          .rotate()
          .resize({
            width: 1080,
            height: 1920,
            fit: "inside",
            withoutEnlargement: true,
          })
          .jpeg({ quality: 82 })
          .toBuffer();
        mediaUrl = await saveUpload("images", `${id}.jpg`, buf);
      }
      const caption =
        typeof req.body.caption === "string"
          ? req.body.caption.trim().slice(0, 200)
          : "";
      const duration = parseInt(String(req.body.durationMs ?? ""), 10);
      const story = await prisma.story.create({
        data: {
          id,
          userId: me,
          mediaUrl,
          mediaType,
          caption: caption || null,
          durationMs:
            Number.isFinite(duration) && duration > 0 ? duration : null,
          expiresAt: new Date(Date.now() + DAY_MS),
        },
        select: {
          id: true,
          mediaUrl: true,
          mediaType: true,
          caption: true,
          durationMs: true,
          createdAt: true,
          expiresAt: true,
        },
      });
      res.status(201).json({ success: true, data: { story } });
    } catch (e) {
      send(res, e);
    }
  },
);

router.post("/:id/view", authenticate, async (req: Request, res: Response) => {
  try {
    const me = (req as AuthenticatedRequest).user!.userId;
    const story = await prisma.story.findFirst({
      where: { id: req.params.id, ...live() },
      select: { id: true, userId: true },
    });
    if (!story) throw fail(404, "This story is no longer available");
    await prisma.storyView.upsert({
      where: { storyId_viewerId: { storyId: story.id, viewerId: me } },
      create: { storyId: story.id, viewerId: me },
      update: {},
    });
    res.json({ success: true, data: {} });
  } catch (e) {
    send(res, e);
  }
});

router.get(
  "/:id/viewers",
  authenticate,
  async (req: Request, res: Response) => {
    try {
      const me = (req as AuthenticatedRequest).user!.userId;
      const story = await prisma.story.findUnique({
        where: { id: req.params.id },
        select: { userId: true },
      });
      if (!story || story.userId !== me) throw fail(404, "Story not found");
      const views = await prisma.storyView.findMany({
        where: { storyId: req.params.id, viewerId: { not: me } },
        orderBy: { createdAt: "desc" },
        take: 100,
        select: { createdAt: true, viewer: { select: userSelect } },
      });
      res.json({
        success: true,
        data: {
          viewers: views.map((v) => ({ ...v.viewer, viewedAt: v.createdAt })),
        },
      });
    } catch (e) {
      send(res, e);
    }
  },
);

router.delete("/:id", authenticate, async (req: Request, res: Response) => {
  try {
    const me = (req as AuthenticatedRequest).user!.userId;
    const story = await prisma.story.findUnique({
      where: { id: req.params.id },
      select: { userId: true, mediaUrl: true },
    });
    if (!story || story.userId !== me) throw fail(404, "Story not found");
    await prisma.story.delete({ where: { id: req.params.id } });
    removeFile(story.mediaUrl);
    res.json({ success: true, data: {} });
  } catch (e) {
    send(res, e);
  }
});

function removeFile(mediaUrl: string) {
  const rel = mediaUrl.replace(/^\/uploads\//, "");
  const abs = path.join(UPLOAD_DIR, rel);
  if (abs.startsWith(UPLOAD_DIR)) fs.rm(abs, { force: true }, () => {});
}

/** Deletes expired stories and their files. Runs hourly; cheap (indexed, batch of 200). */
export function startStoryCleanup() {
  const run = async () => {
    try {
      const old = await prisma.story.findMany({
        where: { expiresAt: { lte: new Date() } },
        select: { id: true, mediaUrl: true },
        take: 200,
      });
      if (!old.length) return;
      await prisma.story.deleteMany({
        where: { id: { in: old.map((s) => s.id) } },
      });
      old.forEach((s) => removeFile(s.mediaUrl));
    } catch (e) {
      console.error("[stories] cleanup failed", e);
    }
  };
  setTimeout(run, 30_000).unref();
  setInterval(run, 60 * 60 * 1000).unref();
}

export default router;
