import { visibleAuthor } from '../../../repositories/privacyRepository';
import { prisma } from '../../../config/prisma';

import { Prisma } from '@prisma/client';

import { SHORT_CODE } from '../../../utils/shortCode';

/** Put in the table the first time it is found empty; after that the table is what counts. */
export const DEFAULT_CATEGORIES = [
  'Film & Animation',
  'Autos & Vehicles',
  'Music',
  'Pets & Animals',
  'Sports',
  'Travel & Events',
  'Gaming',
  'People & Blogs',
  'Comedy',
  'Entertainment',
  'News & Politics',
  'Howto & Style',
  'Education',
  'Science & Technology',
];

export function countVideoCategories() {
  return prisma.videoCategory.count();
}

export function createManyVideoCategories() {
  return prisma.videoCategory.createMany({
    data: DEFAULT_CATEGORIES.map((name, sortOrder) => ({ name, sortOrder })),
    skipDuplicates: true,
  });
}

export function listVideoCategories() {
  return prisma.videoCategory.findMany({
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    select: { id: true, name: true },
  });
}

export function findCommunity(communityId: string) {
  return prisma.community.findUnique({
    where: { id: communityId },
    select: { creatorId: true, isRestricted: true },
  });
}

export function findVideoCategory(categoryId: string) {
  return prisma.videoCategory.findUnique({ where: { id: categoryId } });
}

export function createPost(data: Prisma.PostCreateArgs['data']) {
  return prisma.post.create({
    data: data,
    include: {
      user: {
        select: {
          id: true,
          username: true,
          displayName: true,
          avatarUrl: true,
        },
      },
      category: { select: { id: true, name: true } },
      extraMedia: { orderBy: { position: 'asc' } },
      community: {
        select: {
          id: true,
          name: true,
          displayName: true,
          iconUrl: true,
        },
      },
    },
  });
}

export function listPosts(
  where: any,
  orderBy: any,
  limit: number,
  cursor: string | undefined,
  userId: string | undefined,
) {
  return prisma.post.findMany({
    where,
    orderBy,
    take: limit + 1,
    cursor: cursor ? { id: cursor } : undefined,
    include: {
      user: {
        select: {
          id: true,
          username: true,
          displayName: true,
          avatarUrl: true,
        },
      },
      extraMedia: { orderBy: { position: 'asc' } },
      community: {
        select: {
          id: true,
          name: true,
          displayName: true,
          iconUrl: true,
        },
      },
      votes: userId
        ? {
            where: { userId },
            select: { voteType: true },
          }
        : false,
    },
  });
}

export function listPostsForGetForYou(ids: string[], userId: string | undefined, feedFilter: Prisma.PostWhereInput[]) {
  return prisma.post.findMany({
    where: { id: { in: ids }, isDeleted: false, user: visibleAuthor(userId), AND: feedFilter },
    include: {
      user: {
        select: {
          id: true,
          username: true,
          displayName: true,
          avatarUrl: true,
        },
      },
      extraMedia: { orderBy: { position: 'asc' } },
      community: {
        select: {
          id: true,
          name: true,
          displayName: true,
          iconUrl: true,
        },
      },
      votes: userId
        ? {
            where: { userId },
            select: { voteType: true },
          }
        : false,
    },
  });
}

export function findFirstPost(postId: string) {
  return prisma.post.findFirst({
    where: { id: postId, isDeleted: false, isLoopMix: true },
    select: { id: true, userId: true, durationMs: true },
  });
}

export function findReelView(key: { userId_postId: { userId: string; postId: string } }) {
  return prisma.reelView.findUnique({ where: key, select: { completion: true } });
}

export function upsertReelView(
  key: { userId_postId: { userId: string; postId: string } },
  userId: string,
  postId: string,
  completion: number,
  beforeCompletion: number | undefined,
) {
  return prisma.reelView.upsert({
    where: key,
    create: { userId, postId, completion, views: 1 },
    update: { completion: Math.max(completion, beforeCompletion ?? 0), views: { increment: 1 } },
  });
}

export function upsertReelViewForMarkNotInterested(userId: string, postId: string) {
  return prisma.reelView.upsert({
    where: { userId_postId: { userId, postId } },
    create: { userId, postId, notInterested: true },
    update: { notInterested: true },
  });
}

export function findFirstPostForGetPostById(postId: string, userId: string | undefined) {
  return prisma.post.findFirst({
    where: {
      // Either the id or the code from a share link.
      ...(SHORT_CODE.test(postId) ? { shortCode: postId } : { id: postId }),
      isDeleted: false,
      user: visibleAuthor(userId),
    },
    include: {
      user: {
        select: {
          id: true,
          username: true,
          displayName: true,
          avatarUrl: true,
          karma: true,
          createdAt: true,
        },
      },
      category: { select: { id: true, name: true } },
      extraMedia: { orderBy: { position: 'asc' } },
      community: {
        select: {
          id: true,
          name: true,
          displayName: true,
          description: true,
          iconUrl: true,
          creator: {
            select: {
              id: true,
              username: true,
              displayName: true,
              avatarUrl: true,
            },
          },
          _count: { select: { posts: true } },
          createdAt: true,
        },
      },
      votes: userId
        ? {
            where: { userId },
            select: { voteType: true },
          }
        : false,
    },
  });
}

export function findPost(postId: string) {
  return prisma.post.findUnique({
    where: { id: postId },
    select: { userId: true, isDeleted: true },
  });
}

export function updatePost(postId: string) {
  return prisma.post.update({
    where: { id: postId },
    data: {
      isDeleted: true,
      deletedAt: new Date(),
    },
  });
}

export function listPostsForGetTrendingPosts(
  where: { isDeleted: boolean; isLoopMix: boolean; user: Prisma.UserWhereInput; AND: Prisma.PostWhereInput[] },
  timeFilter: Date,
  choose: { id: boolean; netScore: boolean; commentCount: boolean; viewCount: boolean; createdAt: boolean },
) {
  return prisma.post.findMany({
    where: { ...where, createdAt: { gte: timeFilter } },
    select: choose,
    orderBy: { createdAt: 'desc' },
    take: 500,
  });
}

export function listPostsForGetTrendingPostsByIsDeleted(
  where: { isDeleted: boolean; isLoopMix: boolean; user: Prisma.UserWhereInput; AND: Prisma.PostWhereInput[] },
  timeFilter: Date,
  choose: { id: boolean; netScore: boolean; commentCount: boolean; viewCount: boolean; createdAt: boolean },
  limit: number,
) {
  return prisma.post.findMany({
    where: { ...where, createdAt: { lt: timeFilter } },
    select: choose,
    orderBy: { createdAt: 'desc' },
    take: limit,
  });
}

export function listPostsForGetTrendingPostsById(ids: string[], userId: string | undefined) {
  return prisma.post.findMany({
    where: { id: { in: ids } },
    include: {
      user: {
        select: {
          id: true,
          username: true,
          displayName: true,
          avatarUrl: true,
        },
      },
      extraMedia: { orderBy: { position: 'asc' } },
      community: {
        select: {
          id: true,
          name: true,
          displayName: true,
          iconUrl: true,
        },
      },
      votes: userId
        ? {
            where: { userId },
            select: { voteType: true },
          }
        : false,
    },
  });
}

export function executeForPosts() {
  return prisma.$executeRaw`
      UPDATE posts SET hot_score =
        SIGN(net_score + 2 * comment_count + view_count / 5)
          * LOG(GREATEST(1, ABS(net_score + 2 * comment_count + view_count / 5))::numeric)::float8
        + EXTRACT(EPOCH FROM created_at) / 45000
      WHERE is_deleted = false`;
}
