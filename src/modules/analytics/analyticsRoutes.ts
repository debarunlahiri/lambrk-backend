import { Router } from "express";
import rateLimit from "express-rate-limit";
import { prisma } from "../../config/prisma";
import { authenticate, AuthenticatedRequest } from "../../middleware/authenticate";
import { apiError } from "../../utils/apiError";
import { visibleAuthor } from "../../utils/privacy";
import { dailySeries } from "../videos/series";
import { audienceOf, GENDERS, SOURCES, Viewer } from "./summary";

/** Which posts were seen and, for their creator, totals about who saw them. Never who. */
const router = Router();

/** The same person seeing a post again counts as another view only after this long. */
const VIEW_GAP_MS = 30 * 60 * 1000;
const MAX_BATCH = 50;

const fail = (status: number, message: string) => Object.assign(new Error(message), { status });

const handle = (fn: (req: AuthenticatedRequest) => Promise<unknown>) => async (req: any, res: any) => {
  try {
    res.json({ success: true, data: await fn(req) });
  } catch (e: any) {
    const err = apiError(e);
    res.status(err.status).json({ success: false, error: err.message });
  }
};

const viewLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  keyGenerator: (req) => (req as AuthenticatedRequest).user!.userId,
  standardHeaders: true,
  legacyHeaders: false,
});

/** The app reports, in batches, the posts that were on screen. */
router.post(
  "/views",
  authenticate,
  viewLimiter,
  handle(async (req) => {
    const userId = req.user!.userId;
    const country = String(req.body?.country ?? "").toUpperCase();
    if (/^[A-Z]{2}$/.test(country)) {
      await prisma.user.updateMany({ where: { id: userId, NOT: { country } }, data: { country } });
      // NOT leaves out rows with no country yet.
      await prisma.user.updateMany({ where: { id: userId, country: null }, data: { country } });
    }
    const wanted = new Map<string, string>();
    for (const view of Array.isArray(req.body?.views) ? req.body.views.slice(0, MAX_BATCH) : []) {
      if (typeof view?.postId !== "string") continue;
      wanted.set(view.postId, SOURCES.includes(view.source) ? view.source : "OTHER");
    }
    if (!wanted.size) return { counted: 0 };
    const posts = await prisma.post.findMany({
      where: { id: { in: [...wanted.keys()] }, isDeleted: false, userId: { not: userId }, user: visibleAuthor(userId) },
      select: { id: true, videoUrl: true, isLoopMix: true },
    });
    const now = new Date();
    const day = new Date(now.toISOString().slice(0, 10));
    let counted = 0;
    for (const post of posts) {
      const key = { postId_userId: { postId: post.id, userId } };
      const before = await prisma.postView.findUnique({ where: key });
      if (before && now.getTime() - before.viewedAt.getTime() < VIEW_GAP_MS) continue;
      counted++;
      await prisma.postView.upsert({
        where: key,
        create: { postId: post.id, userId, source: wanted.get(post.id)!, viewedAt: now },
        update: { views: { increment: 1 }, viewedAt: now },
      });
      // Ordinary videos already have their days counted from real watching.
      if (!post.videoUrl || post.isLoopMix) {
        await prisma.postDaily.upsert({
          where: { postId_day: { postId: post.id, day } },
          create: { postId: post.id, day, views: 1 },
          update: { views: { increment: 1 } },
        });
      }
    }
    return { counted };
  }),
);

/** What the signed-in person chose to share for creators' totals. */
router.get(
  "/about",
  authenticate,
  handle(async (req) => {
    const user = await prisma.user.findUnique({ where: { id: req.user!.userId }, select: { gender: true, region: true } });
    return { gender: user?.gender ?? null, region: user?.region ?? null };
  }),
);

router.put(
  "/about",
  authenticate,
  handle(async (req) => {
    const gender = GENDERS.includes(req.body?.gender) ? req.body.gender : null;
    const region = String(req.body?.region ?? "").replace(/\s+/g, " ").trim().slice(0, 60) || null;
    await prisma.user.update({ where: { id: req.user!.userId }, data: { gender, region } });
    return { gender, region };
  }),
);

const postSelect = {
  id: true, title: true, caption: true, imageUrl: true, thumbnailUrl: true, videoUrl: true, isLoopMix: true,
  createdAt: true, viewCount: true, upvotes: true, commentCount: true,
} as const;

/** The totals for some of [ownerId]'s posts. */
async function report(ownerId: string, where: Record<string, unknown>) {
  const posts = await prisma.post.findMany({
    where: { ...where, userId: ownerId, isDeleted: false },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: postSelect,
  });
  const ids = posts.map((p) => p.id);
  const others = { postId: { in: ids }, userId: { not: ownerId } };
  const [seen, watched, reels, days, daily] = await Promise.all([
    prisma.postView.findMany({ where: others, select: { postId: true, userId: true, views: true, source: true } }),
    prisma.videoWatch.findMany({ where: others, select: { postId: true, userId: true, views: true, watchedMs: true } }),
    prisma.reelView.findMany({ where: { ...others, views: { gt: 0 } }, select: { postId: true, userId: true, views: true } }),
    prisma.postDaily.findMany({ where: { postId: { in: ids } } }),
    dailySeries(ids, ownerId),
  ]);
  const byDate = new Map(daily.map((d) => [d.date, d]));
  for (const row of days) {
    const day = byDate.get(row.day.toISOString().slice(0, 10));
    if (day) day.views += row.views;
  }

  const sum = (rows: { postId: string; views: number }[]) => {
    const by = new Map<string, number>();
    for (const row of rows) by.set(row.postId, (by.get(row.postId) ?? 0) + row.views);
    return by;
  };
  const impressions = sum(seen);
  const reelViews = sum(reels);
  const items = posts.map((p) => {
    const kind = p.isLoopMix ? "LOOPMIX" : p.videoUrl ? "VIDEO" : "POST";
    const views =
      kind === "VIDEO" ? p.viewCount
      : Math.max(impressions.get(p.id) ?? 0, reelViews.get(p.id) ?? 0);
    return {
      id: p.id,
      kind,
      title: p.title || p.caption?.split("\n")[0]?.slice(0, 100) || (kind === "VIDEO" ? "Video" : kind === "LOOPMIX" ? "LoopMix" : "Post"),
      thumbnailUrl: p.imageUrl ?? p.thumbnailUrl,
      createdAt: p.createdAt,
      views,
      likes: p.upvotes,
      comments: p.commentCount,
    };
  });

  // Everyone who saw or watched any of them, once each, with where they first came across it.
  const sources = new Map<string, string | null>();
  for (const row of seen) if (!sources.get(row.userId)) sources.set(row.userId, row.source);
  for (const row of [...watched.filter((w) => w.views > 0), ...reels]) if (!sources.has(row.userId)) sources.set(row.userId, null);
  const viewerIds = [...sources.keys()];
  const [users, follows] = await Promise.all([
    prisma.user.findMany({
      where: { id: { in: viewerIds } },
      select: { id: true, dateOfBirth: true, gender: true, country: true, region: true },
    }),
    prisma.follow.findMany({ where: { followingId: ownerId, followerId: { in: viewerIds } }, select: { followerId: true } }),
  ]);
  const following = new Set(follows.map((f) => f.followerId));
  const viewers: Viewer[] = users.map((u) => ({ ...u, follows: following.has(u.id), source: sources.get(u.id) ?? null }));

  return {
    views: items.reduce((total, i) => total + i.views, 0),
    viewers: viewers.length,
    likes: items.reduce((total, i) => total + i.likes, 0),
    comments: items.reduce((total, i) => total + i.comments, 0),
    watchMs: watched.reduce((total, w) => total + w.watchedMs, 0),
    daily,
    audience: audienceOf(viewers),
    items,
  };
}

router.get(
  "/",
  authenticate,
  handle((req) => report(req.user!.userId, {})),
);

router.get(
  "/posts/:id",
  authenticate,
  handle(async (req) => {
    const result = await report(req.user!.userId, { id: req.params.id });
    // Someone else's post looks the same as one that isn't there.
    if (!result.items.length) throw fail(404, "Post not found");
    return result;
  }),
);

export default router;
