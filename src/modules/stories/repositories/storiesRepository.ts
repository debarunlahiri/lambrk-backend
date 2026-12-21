import { prisma } from '../../../config/prisma';
import { Prisma } from '@prisma/client';

export const userSelect = {
  id: true,
  username: true,
  displayName: true,
  avatarUrl: true,
} as const;

/** Active (not expired) stories only. */
export const live = () => ({ expiresAt: { gt: new Date() } });

export const DAY_MS = 24 * 60 * 60 * 1000;

export function findUser(me: string) {
  return prisma.user.findUnique({ where: { id: me }, select: { storyAudience: true } });
}

export function listCloseFriends(me: string) {
  return prisma.closeFriend.findMany({
    where: { userId: me },
    orderBy: { createdAt: 'desc' },
    take: 500,
    select: { friend: { select: userSelect } },
  });
}

export function updateUser(me: string, audience: 'EVERYONE' | 'FOLLOWERS' | 'MUTUALS' | 'CLOSE_FRIENDS') {
  return prisma.user.update({ where: { id: me }, data: { storyAudience: audience } });
}

export function deleteManyCloseFriends(key: { userId: string; friendId: string }) {
  return prisma.closeFriend.deleteMany({ where: key });
}

export function findUserForSetCloseFriend(friendId: string) {
  return prisma.user.findUnique({ where: { id: friendId }, select: { id: true } });
}

export function upsertCloseFriend(key: { userId: string; friendId: string }) {
  return prisma.closeFriend.upsert({ where: { userId_friendId: key }, create: key, update: {} });
}

export function listFollows(me: string) {
  return prisma.follow.findMany({
    where: { followerId: me },
    select: { followingId: true },
    take: 500,
  });
}

export function listUserRestrictions(me: string) {
  return prisma.userRestriction.findMany({
    where: { userId: me },
    select: { targetId: true },
  });
}

export function listStories(ids: string[], me: string) {
  return prisma.story.findMany({
    where: { userId: { in: ids }, ...live() },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      userId: true,
      createdAt: true,
      user: { select: userSelect },
      views: { where: { viewerId: me }, select: { id: true } },
    },
    take: 1000,
  });
}

export function listStoriesForGetUserStories(userId: string, me: string) {
  return prisma.story.findMany({
    where: { userId: userId, ...live() },
    orderBy: { createdAt: 'asc' },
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
}

export function countStories(me: string) {
  return prisma.story.count({ where: { userId: me, ...live() } });
}

export function createStory(data: Prisma.StoryCreateArgs['data']) {
  return prisma.story.create({
    data: data,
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
}

export function findFirstStory(id: string) {
  return prisma.story.findFirst({
    where: { id: id, ...live() },
    select: { id: true, userId: true },
  });
}

export function upsertStoryView(storyId: string, me: string) {
  return prisma.storyView.upsert({
    where: { storyId_viewerId: { storyId: storyId, viewerId: me } },
    create: { storyId: storyId, viewerId: me },
    update: {},
  });
}

export function findStory(id: string) {
  return prisma.story.findUnique({
    where: { id: id },
    select: { userId: true },
  });
}

export function listStoryViews(id: string, me: string) {
  return prisma.storyView.findMany({
    where: { storyId: id, viewerId: { not: me } },
    orderBy: { createdAt: 'desc' },
    take: 100,
    select: { createdAt: true, viewer: { select: userSelect } },
  });
}

export function findStoryForDeleteStory(id: string) {
  return prisma.story.findUnique({
    where: { id: id },
    select: { userId: true, mediaUrl: true },
  });
}

export function deleteStory(id: string) {
  return prisma.story.delete({ where: { id: id } });
}
