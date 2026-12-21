import { prisma } from '../config/prisma';
import { Prisma } from '@prisma/client';

/**
 * A private account's activity is for its owner and the followers it has let in. Use [visibleAuthor] as the
 * author condition of anything listed, and [canSee] where one account is already known.
 * Uploaded files have public addresses, so this hides where things are listed, not the files themselves.
 */
export function visibleAuthor(viewerId?: string): Prisma.UserWhereInput {
  // A closed or banned account's posts are not listed to anyone.
  if (!viewerId) return { privateAccount: false, isBanned: false };
  return {
    isBanned: false,
    OR: [
      { privateAccount: false },
      { id: viewerId },
      // "followers" are the Follow rows where this user is the one followed.
      { followers: { some: { followerId: viewerId } } },
    ],
    // A block works both ways: neither sees the other.
    restrictionsOn: { none: { userId: viewerId, kind: 'block' } },
    restrictionsMade: { none: { targetId: viewerId, kind: 'block' } },
  };
}

export function findFirstUserRestriction(a: string, b: string) {
  return prisma.userRestriction.findFirst({
    where: {
      kind: 'block',
      OR: [
        { userId: a, targetId: b },
        { userId: b, targetId: a },
      ],
    },
    select: { id: true },
  });
}

export function findFirstUserRestrictionForIsSilenced(userId: string, actorId: string) {
  return prisma.userRestriction.findFirst({
    where: {
      OR: [
        { userId, targetId: actorId, kind: { in: ['mute', 'block', 'restrict'] } },
        { userId: actorId, targetId: userId, kind: 'block' },
      ],
    },
    select: { id: true },
  });
}

export function listPostFeedbacks(viewerId: string) {
  return prisma.postFeedback.findMany({
    where: { userId: viewerId, kind: 'fewer' },
    orderBy: { createdAt: 'desc' },
    take: 50,
    select: { post: { select: { caption: true } } },
  });
}

export function findFirstUser(authorId: string, viewerId: string | undefined) {
  return prisma.user.findFirst({
    where: { AND: [{ id: authorId }, visibleAuthor(viewerId)] },
    select: { id: true },
  });
}
