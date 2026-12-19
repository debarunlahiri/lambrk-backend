import { isBlocked } from "../../utils/privacy";
import { canViewStories, STORY_AUDIENCES } from "../../utils/storyAccess";
import { screen } from "../ai/moderation";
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
const MAX_VIDEO_MS = 121_000; // 2 minutes, plus the moment cameras take to stop
const IMAGE_TYPES = /^image\/(jpeg|png|gif|webp|heic|heif)$/;
const VIDEO_TYPES = /^video\/(mp4|quicktime|webm|3gpp|x-matroska|x-m4v)$/;

// Streamed to disk, never held in RAM (512 MB server).
const upload = multer({
  storage: multer.diskStorage({
    destination: TMP_DIR,
    filename: (_req, _file, cb) => cb(null, uuidv4()),
  }),
  limits: { fileSize: 100 * 1024 * 1024, files: 1 },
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

/** My story audience, and who is on my close friends list. */
router.get("/settings", authenticate, async (req: Request, res: Response) => {
  try {
    const me = (req as AuthenticatedRequest).user!.userId;
    const [user, friends] = await Promise.all([
      prisma.user.findUnique({ where: { id: me }, select: { storyAudience: true } }),
      prisma.closeFriend.findMany({ where: { userId: me }, orderBy: { createdAt: "desc" }, take: 500, select: { friend: { select: userSelect } } }),
    ]);
    res.json({ success: true, data: { audience: user?.storyAudience ?? "EVERYONE", closeFriends: friends.map((f) => f.friend) } });
  } catch (e) {
    send(res, e);
  }
});

router.put("/settings", authenticate, async (req: Request, res: Response) => {
  try {
    const me = (req as AuthenticatedRequest).user!.userId;
    const audience = STORY_AUDIENCES.find((a) => a === req.body?.audience);
    if (!audience) throw fail(400, "Unknown audience");
    await prisma.user.update({ where: { id: me }, data: { storyAudience: audience } });
    res.json({ success: true, data: { audience } });
  } catch (e) {
    send(res, e);
  }
});

router.put("/close-friends/:userId", authenticate, async (req: Request, res: Response) => {
  try {
    const me = (req as AuthenticatedRequest).user!.userId;
    const friendId = req.params.userId;
    const key = { userId: me, friendId };
    if (req.body?.on === false) {
      await prisma.closeFriend.deleteMany({ where: key });
    } else {
      if (friendId === me) throw fail(400, "That's your own account");
      const friend = await prisma.user.findUnique({ where: { id: friendId }, select: { id: true } });
      if (!friend || (await isBlocked(me, friendId))) throw fail(404, "User not found");
      await prisma.closeFriend.upsert({ where: { userId_friendId: key }, create: key, update: {} });
    }
    res.json({ success: true, data: {} });
  } catch (e) {
    send(res, e);
  }
});

/** Tray: me first, then people I follow who have an active story. Unseen ones come first. */
router.get("/", authenticate, async (req: Request, res: Response) => {
  try {
    const me = (req as AuthenticatedRequest).user!.userId;
    const follows = await prisma.follow.findMany({
      where: { followerId: me },
      select: { followingId: true },
      take: 500,
    });
    // Accounts hidden, muted or blocked drop out of the row of stories.
    const quiet = await prisma.userRestriction.findMany({
      where: { userId: me },
      select: { targetId: true },
    });
    const left = new Set(quiet.map((q) => q.targetId));
    const followed = follows.map((f) => f.followingId).filter((id) => !left.has(id));
    const shown = await Promise.all(followed.map((id) => canViewStories(id, me)));
    const ids = [me, ...followed.filter((_, i) => shown[i])];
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
      if (!(await canViewStories(req.params.userId, me)))
        throw fail(404, "This story is no longer available");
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
        throw fail(400, "Story videos can be up to 2 minutes.");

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
      screen({ type: "story", id: story.id, userId: me, text: caption, imageUrl: mediaType === "IMAGE" ? story.mediaUrl : null });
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
    if (!story || !(await canViewStories(story.userId, me)))
      throw fail(404, "This story is no longer available");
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
    await removeFile(story.mediaUrl);
    await prisma.story.delete({ where: { id: req.params.id } });
    res.json({ success: true, data: {} });
  } catch (e) {
    send(res, e);
  }
});

/** Removes a story's file from disk; a file that is already gone counts as removed. */
async function removeFile(mediaUrl: string) {
  const file = path.resolve(UPLOAD_DIR, mediaUrl.replace(/^\/uploads\//, ""));
  if (file.startsWith(UPLOAD_DIR + path.sep))
    await fs.promises.rm(file, { force: true });
}

/**
 * Deletes every expired story for good: its file first, then its row (views go with it). A file that
 * can't be removed keeps its row, so the next run tries again instead of leaving it on disk unnoticed.
 */
async function purgeExpired() {
  for (;;) {
    const old = await prisma.story.findMany({
      where: { expiresAt: { lte: new Date() } },
      select: { id: true, mediaUrl: true },
      take: 200,
    });
    if (!old.length) return;
    const results = await Promise.allSettled(old.map((s) => removeFile(s.mediaUrl)));
    const gone = old.filter((_, i) => results[i].status === "fulfilled");
    results.forEach((r) => {
      if (r.status === "rejected") console.error("[stories] couldn't delete a file", r.reason);
    });
    if (!gone.length) return;
    await prisma.story.deleteMany({ where: { id: { in: gone.map((s) => s.id) } } });
  }
}

/** Checks every minute, so a story is gone from disk about a minute after its 24 hours are up. */
export function startStoryCleanup() {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await purgeExpired();
    } catch (e) {
      console.error("[stories] cleanup failed", e);
    } finally {
      running = false;
    }
  };
  // Also soon after starting, for whatever expired while the server was down.
  setTimeout(run, 10_000).unref();
  setInterval(run, 60_000).unref();
}

export default router;
