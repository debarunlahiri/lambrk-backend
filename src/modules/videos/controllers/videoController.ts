import * as videoRepo from '../repositories/videoRepository';
import { AuthenticatedRequest } from '../../../middleware/authenticate';
import { apiError } from '../../../utils/apiError';

import { feedFilter } from '../../../utils/privacy';
import { dailySeries, retention } from '../services/seriesService';
import { relatedness } from '../services/relatednessService';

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
  const post = await videoRepo.findFirstPost(postId, viewerId);
  if (!post) throw fail(404, 'Video not found');
  return post;
}

const ms = (value: unknown, max: number) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : 0;
};

/** Everything I have posted as video, together and one by one. Ahead of "/:id" routes. */
export const getVideoAnalytics = handle(async (req) => {
  const userId = req.user!.userId;
  const posts = await videoRepo.listPosts(userId);
  const others = { postId: { in: posts.map((p) => p.id) }, userId: { not: userId } };
  const [sums, people] = await Promise.all([videoRepo.groupVideoWatchs(others), videoRepo.listVideoWatchs(others)]);
  const watched = new Map(sums.map((s) => [s.postId, s._sum.watchedMs ?? 0]));
  const videos = posts.map((p) => ({
    id: p.id,
    title: p.title || p.caption?.split('\n')[0]?.slice(0, 100) || 'Video',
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
    daily: await dailySeries(
      posts.map((p) => p.id),
      userId,
    ),
    videos,
  };
});

export const getProgress = handle(async (req) => {
  const row = await videoRepo.findVideoWatch(req.user!.userId, req.params.id);
  return { positionMs: row?.positionMs ?? 0, durationMs: row?.durationMs ?? 0 };
});

export const saveProgress = handle(async (req) => {
  const userId = req.user!.userId;
  const post = await video(req.params.id, userId);
  const durationMs = ms(req.body?.durationMs, 24 * 60 * 60 * 1000) || post.durationMs || 0;
  const positionMs = ms(req.body?.positionMs, durationMs || 24 * 60 * 60 * 1000);
  const key = { userId_postId: { userId, postId: post.id } };
  const before = await videoRepo.findVideoWatchForSaveProgress(key);
  const now = Date.now();
  // Nobody can have watched much more than the time since they last told us.
  const elapsed = before ? now - before.updatedAt.getTime() : MAX_REPORT_MS;
  const added = ms(req.body?.watchedMs, Math.min(MAX_REPORT_MS, elapsed * 2 + 5_000));
  // A sitting starts again after a long enough break.
  const sitting = before && elapsed < VIEW_GAP_MS ? before.sittingMs + added : added;
  const needed = durationMs ? Math.min(VIEW_AFTER_MS, durationMs / 2) : VIEW_AFTER_MS;
  const counts =
    post.userId !== userId &&
    sitting >= needed &&
    (!before?.viewedAt || now - before.viewedAt.getTime() >= VIEW_GAP_MS);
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
  await videoRepo.transactionForSaveProgress(key, userId, post.id, added, counts, data, post.userId, now);
  return { positionMs: data.positionMs };
});

/** For the person who posted it: how the video is doing. */
export const getVideoStats = handle(async (req) => {
  const post = await video(req.params.id, req.user!.userId);
  if (post.userId !== req.user!.userId) throw fail(403, 'Only the creator can see these');
  const others = { postId: post.id, userId: { not: post.userId } };
  const [totals, viewers, finished, row] = await Promise.all([
    videoRepo.aggregateVideoWatchs(others),
    videoRepo.countVideoWatchs(others),
    videoRepo.countVideoWatchsForGetVideoStats(others),
    videoRepo.findPost(post.id),
  ]);
  const seen = await videoRepo.listVideoWatchsForGetVideoStats(others);
  const watched = totals._sum.watchedMs ?? 0;
  const views = totals._sum.views ?? 0;
  // A post with no length of its own takes the longest any player reported.
  const longest = row?.durationMs ? null : await videoRepo.aggregateVideoWatchsForGetVideoStats(post.id);
  const length = row?.durationMs || longest?._max.durationMs || 0;
  return {
    daily: await dailySeries([post.id], post.userId),
    retention: retention(seen, length),
    title: row?.title || row?.caption?.split('\n')[0]?.slice(0, 100) || 'Video',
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
});

/** Videos like the one being watched: same creator, category, tags or community, unwatched ones first. */
export const getRelatedVideos = handle(async (req) => {
  const viewerId = req.user?.userId;
  const current = await video(req.params.id, viewerId);
  const candidates = await videoRepo.listPostsForGetRelatedVideos(current.id, viewerId, await feedFilter(viewerId));
  const seen = new Set(
    viewerId ? (await videoRepo.listVideoWatchsForGetRelatedVideos(viewerId)).map((w) => w.postId) : [],
  );
  // Handed out a page at a time as the list is scrolled.
  const offset = Math.max(0, Math.trunc(Number(req.query.offset)) || 0);
  const limit = 12;
  const ranked = candidates
    .map((post) => ({ post, score: relatedness(current, post, seen.has(post.id)) }))
    .sort((a, b) => b.score - a.score || (a.post.id < b.post.id ? -1 : 1));
  return { posts: ranked.slice(offset, offset + limit).map((x) => x.post), hasMore: offset + limit < ranked.length };
});
