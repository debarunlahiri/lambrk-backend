import * as analyticsRepo from '../repositories/analyticsRepository';
import { AuthenticatedRequest } from '../../../middleware/authenticate';
import { apiError } from '../../../utils/apiError';

import { dailySeries } from '../../videos/services/seriesService';
import { Viewer, audienceOf, SOURCES, GENDERS } from '../services/summaryService';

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

/** The totals for some of [ownerId]'s posts. */
async function report(ownerId: string, where: Record<string, unknown>) {
  const posts = await analyticsRepo.listPosts(where, ownerId);
  const ids = posts.map((p) => p.id);
  const others = { postId: { in: ids }, userId: { not: ownerId } };
  const [seen, watched, reels, days, daily] = await Promise.all([
    analyticsRepo.listPostViews(others),
    analyticsRepo.listVideoWatchs(others),
    analyticsRepo.listReelViews(others),
    analyticsRepo.listPostDailies(ids),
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
    const kind = p.isLoopMix ? 'LOOPMIX' : p.videoUrl ? 'VIDEO' : 'POST';
    const views = kind === 'VIDEO' ? p.viewCount : Math.max(impressions.get(p.id) ?? 0, reelViews.get(p.id) ?? 0);
    return {
      id: p.id,
      kind,
      title:
        p.title ||
        p.caption?.split('\n')[0]?.slice(0, 100) ||
        (kind === 'VIDEO' ? 'Video' : kind === 'LOOPMIX' ? 'LoopMix' : 'Post'),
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
  for (const row of [...watched.filter((w) => w.views > 0), ...reels])
    if (!sources.has(row.userId)) sources.set(row.userId, null);
  const viewerIds = [...sources.keys()];
  const [users, follows] = await Promise.all([
    analyticsRepo.listUsers(viewerIds),
    analyticsRepo.listFollows(ownerId, viewerIds),
  ]);
  const following = new Set(follows.map((f) => f.followerId));
  const viewers: Viewer[] = users.map((u) => ({
    ...u,
    follows: following.has(u.id),
    source: sources.get(u.id) ?? null,
  }));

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

/** The app reports, in batches, the posts that were on screen. */
export const recordViews = handle(async (req) => {
  const userId = req.user!.userId;
  const country = String(req.body?.country ?? '').toUpperCase();
  if (/^[A-Z]{2}$/.test(country)) {
    await analyticsRepo.updateManyUsers(userId, country);
    // NOT leaves out rows with no country yet.
    await analyticsRepo.updateManyUsersForRecordViews(userId, country);
  }
  const wanted = new Map<string, string>();
  for (const view of Array.isArray(req.body?.views) ? req.body.views.slice(0, MAX_BATCH) : []) {
    if (typeof view?.postId !== 'string') continue;
    wanted.set(view.postId, SOURCES.includes(view.source) ? view.source : 'OTHER');
  }
  if (!wanted.size) return { counted: 0 };
  const posts = await analyticsRepo.listPostsForRecordViews(wanted, userId);
  const now = new Date();
  const day = new Date(now.toISOString().slice(0, 10));
  let counted = 0;
  for (const post of posts) {
    const key = { postId_userId: { postId: post.id, userId } };
    const before = await analyticsRepo.findPostView(key);
    if (before && now.getTime() - before.viewedAt.getTime() < VIEW_GAP_MS) continue;
    counted++;
    await analyticsRepo.upsertPostView(key, post.id, userId, wanted, now);
    // Ordinary videos already have their days counted from real watching.
    if (!post.videoUrl || post.isLoopMix) {
      await analyticsRepo.upsertPostDaily(post.id, day);
    }
  }
  return { counted };
});

/** What the signed-in person chose to share for creators' totals. */
export const getAbout = handle(async (req) => {
  const user = await analyticsRepo.findUser(req.user!.userId);
  return { gender: user?.gender ?? null, region: user?.region ?? null };
});

export const updateAbout = handle(async (req) => {
  const gender = GENDERS.includes(req.body?.gender) ? req.body.gender : null;
  const region =
    String(req.body?.region ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60) || null;
  await analyticsRepo.updateUser(req.user!.userId, gender, region);
  return { gender, region };
});

export const getOverview = handle((req) => report(req.user!.userId, {}));

export const getPostAnalytics = handle(async (req) => {
  const result = await report(req.user!.userId, { id: req.params.id });
  // Someone else's post looks the same as one that isn't there.
  if (!result.items.length) throw fail(404, 'Post not found');
  return result;
});
