import { prisma } from '../../../config/prisma';
import { privacySelect } from '../../../utils/privacy';
import { Prisma } from '@prisma/client';

export const userSelect = {
  id: true,
  username: true,
  displayName: true,
  avatarUrl: true,
  coverUrl: true,
  bio: true,
  location: true,
  website: true,
  karma: true,
  createdAt: true,
} as const;

export function listStories(authorId: string, viewerId: string) {
  return prisma.story.findMany({
    where: { userId: authorId, expiresAt: { gt: new Date() } },
    select: { views: { where: { viewerId }, select: { id: true } } },
  });
}

export function findUser(username: string) {
  return prisma.user.findUnique({
    where: { username },
    select: { ...userSelect, ...privacySelect },
  });
}

export function countPosts(id: string) {
  return prisma.post.count({ where: { userId: id, isLoopMix: false } });
}

export function countFollows(id: string) {
  return prisma.follow.count({ where: { followingId: id } });
}

export function countFollowsForGetProfile(id: string) {
  return prisma.follow.count({ where: { followerId: id } });
}

export function findFollow(viewerId: string, id: string) {
  return prisma.follow.findUnique({
    where: {
      followerId_followingId: {
        followerId: viewerId,
        followingId: id,
      },
    },
    select: { id: true },
  });
}

export function findFollowRequest(viewerId: string, id: string) {
  return prisma.followRequest.findUnique({
    where: { requesterId_targetId: { requesterId: viewerId, targetId: id } },
    select: { id: true },
  });
}

export function findUserForRestrict(targetId: string) {
  return prisma.user.findUnique({ where: { id: targetId }, select: { id: true } });
}

export function deleteManyUserRestrictions(key: { userId: string; targetId: string; kind: string }) {
  return prisma.userRestriction.deleteMany({ where: key });
}

export function upsertUserRestriction(key: { userId: string; targetId: string; kind: string }) {
  return prisma.userRestriction.upsert({
    where: { userId_targetId_kind: key },
    create: key,
    update: {},
  });
}

export function deleteManyFollows(either: { followerId: string; followingId: string }[]) {
  return prisma.follow.deleteMany({ where: { OR: either } });
}

export function deleteManyFollowRequests(userId: string, targetId: string) {
  return prisma.followRequest.deleteMany({
    where: {
      OR: [
        { requesterId: userId, targetId },
        { requesterId: targetId, targetId: userId },
      ],
    },
  });
}

export function listUserRestrictions(userId: string) {
  return prisma.userRestriction.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    take: 200,
    select: { kind: true, target: { select: userSelect } },
  });
}

export function getUser(userId: string) {
  return prisma.user.findUniqueOrThrow({ where: { id: userId }, select: privacySelect });
}

export function updateUser(userId: string, data: Record<string, boolean>) {
  return prisma.user.update({
    where: { id: userId },
    data,
    select: privacySelect,
  });
}

export function listFollowRequests(userId: string) {
  return prisma.followRequest.findMany({
    where: { targetId: userId },
    select: { requesterId: true },
  });
}

export function createManyFollows(waiting: { requesterId: string }[], userId: string) {
  return prisma.follow.createMany({
    data: waiting.map((w) => ({ followerId: w.requesterId, followingId: userId })),
    skipDuplicates: true,
  });
}

export function deleteManyFollowRequestsForUpdatePrivacy(userId: string) {
  return prisma.followRequest.deleteMany({ where: { targetId: userId } });
}

export function listFollowRequestsForFollowRequests(userId: string) {
  return prisma.followRequest.findMany({
    where: { targetId: userId, requester: { isBanned: false } },
    orderBy: { createdAt: 'asc' },
    take: 100,
    select: { requester: { select: userSelect } },
  });
}

export function deleteManyFollowRequestsForAnswerFollowRequest(key: { requesterId: string; targetId: string }) {
  return prisma.followRequest.deleteMany({ where: key });
}

export function createManyFollowsForAnswerFollowRequest(requesterId: string, userId: string) {
  return prisma.follow.createMany({
    data: [{ followerId: requesterId, followingId: userId }],
    skipDuplicates: true,
  });
}

export function findUserForUpdateProfile(userId: string) {
  return prisma.user.findUnique({ where: { id: userId }, select: { username: true } });
}

export function findFirstUser(userId: string, wanted: string) {
  return prisma.user.findFirst({
    where: { id: { not: userId }, username: { equals: wanted, mode: 'insensitive' } },
    select: { id: true },
  });
}

export function updateUserForUpdateProfile(userId: string, data: Prisma.UserUpdateArgs['data']) {
  return prisma.user.update({
    where: { id: userId },
    data: data,
    select: userSelect,
  });
}

export function findUserForSetImage(userId: string) {
  return prisma.user.findUnique({
    where: { id: userId },
    select: { avatarUrl: true, coverUrl: true },
  });
}

export function updateUserForSetImage(userId: string, field: 'avatarUrl' | 'coverUrl', url: string) {
  return prisma.user.update({
    where: { id: userId },
    data: { [field]: url },
    select: userSelect,
  });
}

export function findUserForSetFollowing(targetId: string) {
  return prisma.user.findUnique({
    where: { id: targetId },
    select: { id: true, privateAccount: true, hideFollowButton: true },
  });
}

export function findFollowForSetFollowing(viewerId: string, targetId: string) {
  return prisma.follow.findUnique({
    where: {
      followerId_followingId: {
        followerId: viewerId,
        followingId: targetId,
      },
    },
    select: { id: true },
  });
}

export function findFollowRequestForSetFollowing(key: { requesterId: string; targetId: string }) {
  return prisma.followRequest.findUnique({
    where: { requesterId_targetId: key },
  });
}

export function createFollowRequest(key: { requesterId: string; targetId: string }) {
  return prisma.followRequest.create({ data: key });
}

export function upsertFollow(viewerId: string, targetId: string) {
  return prisma.follow.upsert({
    where: {
      followerId_followingId: {
        followerId: viewerId,
        followingId: targetId,
      },
    },
    create: { followerId: viewerId, followingId: targetId },
    update: {},
  });
}

export function deleteManyFollowsForSetFollowing(viewerId: string, targetId: string) {
  return prisma.follow.deleteMany({
    where: { followerId: viewerId, followingId: targetId },
  });
}

export function deleteManyFollowRequestsForSetFollowing(viewerId: string, targetId: string) {
  return prisma.followRequest.deleteMany({
    where: { requesterId: viewerId, targetId },
  });
}

export function countFollowsForSetFollowing(targetId: string) {
  return prisma.follow.count({
    where: { followingId: targetId },
  });
}

export function findUserForList(userId: string) {
  return prisma.user.findUnique({
    where: { id: userId },
    select: { hideFollowerList: true, hideFollowingList: true },
  });
}

export function listFollows(isFollowers: boolean, userId: string, limit: number, cursor: string | undefined) {
  return prisma.follow.findMany({
    where: isFollowers ? { followingId: userId } : { followerId: userId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    include: {
      follower: { select: userSelect },
      following: { select: userSelect },
    },
  });
}

export function listFollowsForList(
  viewerId: string,
  people: {
    id: string;
    createdAt: Date;
    username: string;
    displayName: string | null;
    bio: string | null;
    location: string | null;
    website: string | null;
    avatarUrl: string | null;
    coverUrl: string | null;
    karma: number;
  }[],
) {
  return prisma.follow.findMany({
    where: {
      followerId: viewerId,
      followingId: { in: people.map((p) => p.id) },
    },
    select: { followingId: true },
  });
}

export function findUserForReportUser(id: string) {
  return prisma.user.findUnique({
    where: { id: id },
    select: { id: true, username: true, displayName: true, bio: true },
  });
}
