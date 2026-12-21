import { visibleAuthor } from '../../../repositories/privacyRepository';
import { prisma } from '../../../config/prisma';

export const postSelect = {
  id: true,
  title: true,
  caption: true,
  imageUrl: true,
  thumbnailUrl: true,
  videoUrl: true,
  isLoopMix: true,
  createdAt: true,
  viewCount: true,
  upvotes: true,
  commentCount: true,
} as const;

export function listPosts(where: Record<string, unknown>, ownerId: string) {
  return prisma.post.findMany({
    where: { ...where, userId: ownerId, isDeleted: false },
    orderBy: { createdAt: 'desc' },
    take: 200,
    select: postSelect,
  });
}

export function listPostViews(others: { postId: { in: string[] }; userId: { not: string } }) {
  return prisma.postView.findMany({ where: others, select: { postId: true, userId: true, views: true, source: true } });
}

export function listVideoWatchs(others: { postId: { in: string[] }; userId: { not: string } }) {
  return prisma.videoWatch.findMany({
    where: others,
    select: { postId: true, userId: true, views: true, watchedMs: true },
  });
}

export function listReelViews(others: { postId: { in: string[] }; userId: { not: string } }) {
  return prisma.reelView.findMany({
    where: { ...others, views: { gt: 0 } },
    select: { postId: true, userId: true, views: true },
  });
}

export function listPostDailies(ids: string[]) {
  return prisma.postDaily.findMany({ where: { postId: { in: ids } } });
}

export function listUsers(viewerIds: string[]) {
  return prisma.user.findMany({
    where: { id: { in: viewerIds } },
    select: { id: true, dateOfBirth: true, gender: true, country: true, region: true },
  });
}

export function listFollows(ownerId: string, viewerIds: string[]) {
  return prisma.follow.findMany({
    where: { followingId: ownerId, followerId: { in: viewerIds } },
    select: { followerId: true },
  });
}

export function updateManyUsers(userId: string, country: string) {
  return prisma.user.updateMany({ where: { id: userId, NOT: { country } }, data: { country } });
}

export function updateManyUsersForRecordViews(userId: string, country: string) {
  return prisma.user.updateMany({ where: { id: userId, country: null }, data: { country } });
}

export function listPostsForRecordViews(wanted: Map<string, string>, userId: string) {
  return prisma.post.findMany({
    where: { id: { in: [...wanted.keys()] }, isDeleted: false, userId: { not: userId }, user: visibleAuthor(userId) },
    select: { id: true, videoUrl: true, isLoopMix: true },
  });
}

export function findPostView(key: { postId_userId: { postId: string; userId: string } }) {
  return prisma.postView.findUnique({ where: key });
}

export function upsertPostView(
  key: { postId_userId: { postId: string; userId: string } },
  postId: string,
  userId: string,
  wanted: Map<string, string>,
  now: Date,
) {
  return prisma.postView.upsert({
    where: key,
    create: { postId: postId, userId, source: wanted.get(postId)!, viewedAt: now },
    update: { views: { increment: 1 }, viewedAt: now },
  });
}

export function upsertPostDaily(postId: string, day: Date) {
  return prisma.postDaily.upsert({
    where: { postId_day: { postId: postId, day } },
    create: { postId: postId, day, views: 1 },
    update: { views: { increment: 1 } },
  });
}

export function findUser(userId: string) {
  return prisma.user.findUnique({
    where: { id: userId },
    select: { gender: true, region: true },
  });
}

export function updateUser(userId: string, gender: any, region: string | null) {
  return prisma.user.update({ where: { id: userId }, data: { gender, region } });
}
