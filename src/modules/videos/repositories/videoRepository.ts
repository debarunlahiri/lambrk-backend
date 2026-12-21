import { visibleAuthor } from '../../../repositories/privacyRepository';
import { prisma } from '../../../config/prisma';

import { Prisma } from '@prisma/client';

export function findFirstPost(postId: string, viewerId: string | undefined) {
  return prisma.post.findFirst({
    where: { id: postId, isDeleted: false, videoUrl: { not: null }, user: visibleAuthor(viewerId) },
    select: { id: true, userId: true, categoryId: true, communityId: true, tags: true, durationMs: true },
  });
}

export function listPosts(userId: string) {
  return prisma.post.findMany({
    where: { userId, isDeleted: false, isLoopMix: false, videoUrl: { not: null } },
    orderBy: { createdAt: 'desc' },
    take: 200,
    select: {
      id: true,
      title: true,
      caption: true,
      imageUrl: true,
      thumbnailUrl: true,
      createdAt: true,
      viewCount: true,
      upvotes: true,
      commentCount: true,
    },
  });
}

export function groupVideoWatchs(others: { postId: { in: string[] }; userId: { not: string } }) {
  return prisma.videoWatch.groupBy({ by: ['postId'], where: others, _sum: { watchedMs: true } });
}

export function listVideoWatchs(others: { postId: { in: string[] }; userId: { not: string } }) {
  return prisma.videoWatch.findMany({
    where: { ...others, views: { gt: 0 } },
    distinct: ['userId'],
    select: { userId: true },
  });
}

export function findVideoWatch(userId: string, id: string) {
  return prisma.videoWatch.findUnique({
    where: { userId_postId: { userId: userId, postId: id } },
    select: { positionMs: true, durationMs: true },
  });
}

export function findVideoWatchForSaveProgress(key: { userId_postId: { userId: string; postId: string } }) {
  return prisma.videoWatch.findUnique({ where: key });
}

export function transactionForSaveProgress(
  key: { userId_postId: { userId: string; postId: string } },
  userId: string,
  postId: string,
  added: number,
  counts: boolean,
  data: {
    viewedAt?: Date | undefined;
    positionMs: number;
    durationMs: number;
    sittingMs: number;
    completed: boolean;
    maxPositionMs: number;
  },
  postUserId: string,
  now: number,
) {
  return prisma.$transaction([
    prisma.videoWatch.upsert({
      where: key,
      create: { userId, postId: postId, watchedMs: added, views: counts ? 1 : 0, ...data },
      update: { watchedMs: { increment: added }, views: { increment: counts ? 1 : 0 }, ...data },
    }),
    ...(counts ? [prisma.post.update({ where: { id: postId }, data: { viewCount: { increment: 1 } } })] : []),
    ...(postUserId !== userId && (added > 0 || counts)
      ? [
          prisma.videoDaily.upsert({
            where: { postId_day: { postId: postId, day: new Date(new Date(now).toISOString().slice(0, 10)) } },
            create: {
              postId: postId,
              day: new Date(new Date(now).toISOString().slice(0, 10)),
              views: counts ? 1 : 0,
              watchMs: added,
            },
            update: { views: { increment: counts ? 1 : 0 }, watchMs: { increment: added } },
          }),
        ]
      : []),
  ]);
}

export function aggregateVideoWatchs(others: { postId: string; userId: { not: string } }) {
  return prisma.videoWatch.aggregate({ where: others, _sum: { watchedMs: true, views: true } });
}

export function countVideoWatchs(others: { postId: string; userId: { not: string } }) {
  return prisma.videoWatch.count({ where: { ...others, views: { gt: 0 } } });
}

export function countVideoWatchsForGetVideoStats(others: { postId: string; userId: { not: string } }) {
  return prisma.videoWatch.count({ where: { ...others, completed: true } });
}

export function findPost(postId: string) {
  return prisma.post.findUnique({
    where: { id: postId },
    select: {
      viewCount: true,
      upvotes: true,
      commentCount: true,
      title: true,
      caption: true,
      imageUrl: true,
      thumbnailUrl: true,
      durationMs: true,
    },
  });
}

export function listVideoWatchsForGetVideoStats(others: { postId: string; userId: { not: string } }) {
  return prisma.videoWatch.findMany({
    where: { ...others, views: { gt: 0 } },
    select: { maxPositionMs: true, completed: true },
  });
}

export function aggregateVideoWatchsForGetVideoStats(postId: string) {
  return prisma.videoWatch.aggregate({ where: { postId: postId }, _max: { durationMs: true } });
}

export function listPostsForGetRelatedVideos(
  currentId: string,
  viewerId: string | undefined,
  feedFilter: Prisma.PostWhereInput[],
) {
  return prisma.post.findMany({
    where: {
      id: { not: currentId },
      isDeleted: false,
      isLoopMix: false,
      videoUrl: { not: null },
      user: visibleAuthor(viewerId),
      AND: feedFilter,
    },
    orderBy: { createdAt: 'desc' },
    take: 1000,
    include: {
      user: { select: { id: true, username: true, displayName: true, avatarUrl: true } },
      extraMedia: { orderBy: { position: 'asc' } },
      community: { select: { id: true, name: true, displayName: true, iconUrl: true } },
    },
  });
}

export function listVideoWatchsForGetRelatedVideos(viewerId: string) {
  return prisma.videoWatch.findMany({
    where: { userId: viewerId, views: { gt: 0 } },
    select: { postId: true },
  });
}
