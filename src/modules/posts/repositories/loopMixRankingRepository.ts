import { prisma } from '../../../config/prisma';
import { Prisma } from '@prisma/client';

/**
 * The LoopMix "For you" order: what the viewer likes and watches, plus a good deal of chance.
 * A ranked list is made once per scroll session and paged through, so pages never repeat or skip.
 */

export const NEWEST_POOL = 400;

export const TOP_POOL = 100;

export function listVotes(
  userId: string,
  latest: { orderBy: { createdAt: 'desc' } },
  post: { select: { userId: boolean; communityId: boolean; caption: boolean } },
) {
  return prisma.vote.findMany({
    where: { userId },
    ...latest,
    take: 200,
    select: { postId: true, voteType: true, post },
  });
}

export function listSavedPosts(
  userId: string,
  latest: { orderBy: { createdAt: 'desc' } },
  post: { select: { userId: boolean; communityId: boolean; caption: boolean } },
) {
  return prisma.savedPost.findMany({ where: { userId }, ...latest, take: 100, select: { post } });
}

export function listComments(
  userId: string,
  latest: { orderBy: { createdAt: 'desc' } },
  post: { select: { userId: boolean; communityId: boolean; caption: boolean } },
) {
  return prisma.comment.findMany({ where: { userId, isDeleted: false }, ...latest, take: 100, select: { post } });
}

export function listReelViews(
  userId: string,
  post: { select: { userId: boolean; communityId: boolean; caption: boolean } },
) {
  return prisma.reelView.findMany({
    where: { userId },
    orderBy: { updatedAt: 'desc' },
    take: 500,
    select: { postId: true, completion: true, views: true, notInterested: true, post },
  });
}

export function listFollows(userId: string) {
  return prisma.follow.findMany({ where: { followerId: userId }, select: { followingId: true } });
}

export function listPosts(
  where: {
    reelViews?: { none: { userId: string; views: { gt: number } } } | undefined;
    isDeleted: boolean;
    isLoopMix: boolean;
    user: Prisma.UserWhereInput;
    AND: Prisma.PostWhereInput[];
  },
  select: {
    id: boolean;
    userId: boolean;
    communityId: boolean;
    caption: boolean;
    netScore: boolean;
    commentCount: boolean;
    createdAt: boolean;
  },
) {
  return prisma.post.findMany({ where, select, orderBy: { createdAt: 'desc' }, take: NEWEST_POOL });
}

export function listPostsForNewSession(
  where: {
    reelViews?: { none: { userId: string; views: { gt: number } } } | undefined;
    isDeleted: boolean;
    isLoopMix: boolean;
    user: Prisma.UserWhereInput;
    AND: Prisma.PostWhereInput[];
  },
  select: {
    id: boolean;
    userId: boolean;
    communityId: boolean;
    caption: boolean;
    netScore: boolean;
    commentCount: boolean;
    createdAt: boolean;
  },
) {
  return prisma.post.findMany({ where, select, orderBy: { netScore: 'desc' }, take: TOP_POOL });
}
