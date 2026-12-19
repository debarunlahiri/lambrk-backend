import { Router } from "express";
import { prisma } from "../../config/prisma";
import { authenticate, AuthenticatedRequest, optionalAuthenticate } from "../../middleware/authenticate";
import { apiError } from "../../utils/apiError";
import { feedFilter, visibleAuthor } from "../../utils/privacy";
import { relatedness } from "./relatedness";
import { dailySeries, retention } from "./series";

/** Videos in posts: where each person got to, what creators' videos were watched, and what to watch next. */
const router = Router();

/** A view counts after this much watching (or half of a shorter video), once per person per half hour. */
const VIEW_AFTER_MS = 10_000;
const VIEW_GAP_MS = 30 * 60 * 1000;
/** The app reports every few seconds; anything claiming more than this at once is not believed. */
const MAX_REPORT_MS = 60_000;

const fail = (status: number, message: string) => Object.assign(new Error(message), { status });

const handle = (fn: (req: AuthenticatedRequest) => Promise<unknown>) => async (req: any, res: any) => {
  try {
    res.json({ success: true, data: await fn(req) });
  } catch (e: any) {
    const err = apiError(e);
    res.status(err.status).json({ success: false, error: err.message });
  }
};

async function video(postId: string, viewerId?: string) {
  const post = await prisma.post.findFirst({
    where: { id: postId, isDeleted: false, videoUrl: { not: null }, user: visibleAuthor(viewerId) },
    select: { id: true, userId: true, categoryId: true, communityId: true, tags: true, durationMs: true },
  });
  if (!post) throw fail(404, "Video not found");
  return post;
}

const ms = (value: unknown, max: number) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : 0;
};

/** Everything I have posted as video, together and one by one. Ahead of "/:id" routes. */
router.get(
  "/analytics",
  authenticate,
  handle(async (req) => {
    const userId = req.user!.userId;
    const posts = await prisma.post.findMany({
      where: { userId, isDeleted: false, isLoopMix: false, videoUrl: { not: null } },
      orderBy: { createdAt: "desc" },
      take: 200,
      select: {
        id: true, title: true, caption: true, imageUrl: true, thumbnailUrl: true, createdAt: true,
        viewCount: true, upvotes: true, commentCount: true,
      },
    });
    const others = { postId: { in: posts.map((p) => p.id) }, userId: { not: userId } };
    const [sums, people] = await Promise.all([
      prisma.videoWatch.groupBy({ by: ["postId"], where: others, _sum: { watchedMs: true } }),
      prisma.videoWatch.findMany({ where: { ...others, views: { gt: 0 } }, distinct: ["userId"], select: { userId: true } }),
    ]);
    const watched = new Map(sums.map((s) => [s.postId, s._sum.watchedMs ?? 0]));
    const videos = posts.map((p) => ({
      id: p.id,
      title: p.title || p.caption?.split("\n")[0]?.slice(0, 100) || "Video",
      thumbnailUrl: p.imageUrl ?? p.thumbnailUrl,
      createdAt: p.createdAt,
      views: p.viewCount,
      likes: p.upvotes,
      comments: p.commentCount,
      watchMs: watched.get(p.id) ?? 0,
    }));
    const total = (pick: (v: (typeof videos)[number]) => number) => videos.reduce((sum, v) => sum + pick(v), 0);
    return {
      views: total((v) => v.views),
      viewers: people.length,
      watchMs: total((v) => v.watchMs),
      likes: total((v) => v.likes),
      comments: total((v) => v.comments),
      daily: await dailySeries(posts.map((p) => p.id), userId),
      videos,
    };
  }),
);

router.get(
  "/:id/progress",
  authenticate,
  handle(async (req) => {
    const row = await prisma.videoWatch.findUnique({
      where: { userId_postId: { userId: req.user!.userId, postId: req.params.id } },
      select: { positionMs: true, durationMs: true },
    });
    return { positionMs: row?.positionMs ?? 0, durationMs: row?.durationMs ?? 0 };
  }),
);

router.put(
  "/:id/progress",
  authenticate,
  handle(async (req) => {
    const userId = req.user!.userId;
    const post = await video(req.params.id, userId);
    const durationMs = ms(req.body?.durationMs, 24 * 60 * 60 * 1000) || post.durationMs || 0;
    const positionMs = ms(req.body?.positionMs, durationMs || 24 * 60 * 60 * 1000);
    const key = { userId_postId: { userId, postId: post.id } };
    const before = await prisma.videoWatch.findUnique({ where: key });
    const now = Date.now();
    // Nobody can have watched much more than the time since they last told us.
    const elapsed = before ? now - before.updatedAt.getTime() : MAX_REPORT_MS;
    const added = ms(req.body?.watchedMs, Math.min(MAX_REPORT_MS, elapsed * 2 + 5_000));
    // A sitting starts again after a long enough break.
    const sitting = before && elapsed < VIEW_GAP_MS ? before.sittingMs + added : added;
    const needed = durationMs ? Math.min(VIEW_AFTER_MS, durationMs / 2) : VIEW_AFTER_MS;
    const counts =
      post.userId !== userId && sitting >= needed && (!before?.viewedAt || now - before.viewedAt.getTime() >= VIEW_GAP_MS);
    // Finished videos start from the beginning next time.
    const finished = durationMs > 0 && positionMs >= durationMs * 0.95;
    const data = {
      positionMs: finished ? 0 : positionMs,
      durationMs,
      sittingMs: sitting,
      completed: finished || !!before?.completed,
      maxPositionMs: Math.max(positionMs, before?.maxPositionMs ?? 0),
      ...(counts ? { viewedAt: new Date(now) } : {}),
    };
    await prisma.$transaction([
      prisma.videoWatch.upsert({
        where: key,
        create: { userId, postId: post.id, watchedMs: added, views: counts ? 1 : 0, ...data },
        update: { watchedMs: { increment: added }, views: { increment: counts ? 1 : 0 }, ...data },
      }),
      ...(counts ? [prisma.post.update({ where: { id: post.id }, data: { viewCount: { increment: 1 } } })] : []),
      ...(post.userId !== userId && (added > 0 || counts)
        ? [
            prisma.videoDaily.upsert({
              where: { postId_day: { postId: post.id, day: new Date(new Date(now).toISOString().slice(0, 10)) } },
              create: { postId: post.id, day: new Date(new Date(now).toISOString().slice(0, 10)), views: counts ? 1 : 0, watchMs: added },
              update: { views: { increment: counts ? 1 : 0 }, watchMs: { increment: added } },
            }),
          ]
        : []),
    ]);
    return { positionMs: data.positionMs };
  }),
);

/** For the person who posted it: how the video is doing. */
router.get(
  "/:id/stats",
  authenticate,
  handle(async (req) => {
    const post = await video(req.params.id, req.user!.userId);
    if (post.userId !== req.user!.userId) throw fail(403, "Only the creator can see these");
    const others = { postId: post.id, userId: { not: post.userId } };
    const [totals, viewers, finished, row] = await Promise.all([
      prisma.videoWatch.aggregate({ where: others, _sum: { watchedMs: true, views: true } }),
      prisma.videoWatch.count({ where: { ...others, views: { gt: 0 } } }),
      prisma.videoWatch.count({ where: { ...others, completed: true } }),
      prisma.post.findUnique({
        where: { id: post.id },
        select: { viewCount: true, upvotes: true, commentCount: true, title: true, caption: true, imageUrl: true, thumbnailUrl: true, durationMs: true },
      }),
    ]);
    const seen = await prisma.videoWatch.findMany({ where: { ...others, views: { gt: 0 } }, select: { maxPositionMs: true, completed: true } });
    const watched = totals._sum.watchedMs ?? 0;
    const views = totals._sum.views ?? 0;
    // A post with no length of its own takes the longest any player reported.
    const longest = row?.durationMs
      ? null
      : await prisma.videoWatch.aggregate({ where: { postId: post.id }, _max: { durationMs: true } });
    const length = row?.durationMs || longest?._max.durationMs || 0;
    return {
      daily: await dailySeries([post.id], post.userId),
      retention: retention(seen, length),
      title: row?.title || row?.caption?.split("\n")[0]?.slice(0, 100) || "Video",
      thumbnailUrl: row?.imageUrl ?? row?.thumbnailUrl ?? null,
      durationMs: length,
      views: row?.viewCount ?? 0,
      viewers,
      watchMs: watched,
      averageMs: views ? Math.round(watched / views) : 0,
      finished,
      likes: row?.upvotes ?? 0,
      comments: row?.commentCount ?? 0,
    };
  }),
);

/** Videos like the one being watched: same creator, category, tags or community, unwatched ones first. */
router.get(
  "/:id/related",
  optionalAuthenticate,
  handle(async (req) => {
    const viewerId = req.user?.userId;
    const current = await video(req.params.id, viewerId);
    const candidates = await prisma.post.findMany({
      where: {
        id: { not: current.id },
        isDeleted: false,
        isLoopMix: false,
        videoUrl: { not: null },
        user: visibleAuthor(viewerId),
        AND: await feedFilter(viewerId),
      },
      orderBy: { createdAt: "desc" },
      take: 1000,
      include: {
        user: { select: { id: true, username: true, displayName: true, avatarUrl: true } },
        extraMedia: { orderBy: { position: "asc" } },
        community: { select: { id: true, name: true, displayName: true, iconUrl: true } },
      },
    });
    const seen = new Set(
      viewerId
        ? (await prisma.videoWatch.findMany({ where: { userId: viewerId, views: { gt: 0 } }, select: { postId: true } })).map((w) => w.postId)
        : [],
    );
    // Handed out a page at a time as the list is scrolled.
    const offset = Math.max(0, Math.trunc(Number(req.query.offset)) || 0);
    const limit = 12;
    const ranked = candidates
      .map((post) => ({ post, score: relatedness(current, post, seen.has(post.id)) }))
      .sort((a, b) => b.score - a.score || (a.post.id < b.post.id ? -1 : 1));
    return { posts: ranked.slice(offset, offset + limit).map((x) => x.post), hasMore: offset + limit < ranked.length };
  }),
);

export default router;
