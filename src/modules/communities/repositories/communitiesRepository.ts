import { prisma } from '../../../config/prisma';
import { Prisma } from '@prisma/client';

/** Member count, plus the viewer's own membership row when signed in. */
export const membershipInclude = (viewerId?: string) => ({
  _count: { select: { posts: true, members: true } },
  members: { where: { userId: viewerId ?? '' }, select: { id: true } },
});

export function findCommunity(name: string) {
  return prisma.community.findUnique({
    where: { name },
  });
}

export function createCommunity(creatorId: string, data: Prisma.CommunityCreateArgs['data']) {
  return prisma.community.create({
    data: data,
    include: {
      creator: {
        select: {
          id: true,
          username: true,
          displayName: true,
          avatarUrl: true,
        },
      },
      ...membershipInclude(creatorId),
    },
  });
}

export function findCommunityForGetCommunityByName(name: string, viewerId: string | undefined) {
  return prisma.community.findUnique({
    where: { name },
    include: {
      creator: {
        select: {
          id: true,
          username: true,
          displayName: true,
          avatarUrl: true,
        },
      },
      ...membershipInclude(viewerId),
    },
  });
}

export function findCommunityForUpdateCommunity(communityId: string) {
  return prisma.community.findUnique({
    where: { id: communityId },
    select: { creatorId: true },
  });
}

export function updateCommunity(
  communityId: string,
  changes: {
    displayName?: string | undefined;
    description?: string | null | undefined;
    rules?: string | null | undefined;
    isPublic?: boolean | undefined;
    isRestricted?: boolean | undefined;
    isOver18?: boolean | undefined;
  },
  userId: string,
) {
  return prisma.community.update({
    where: { id: communityId },
    data: changes,
    include: {
      creator: {
        select: {
          id: true,
          username: true,
          displayName: true,
          avatarUrl: true,
        },
      },
      ...membershipInclude(userId),
    },
  });
}

export function findCommunityForSetImage(communityId: string) {
  return prisma.community.findUnique({
    where: { id: communityId },
    select: { creatorId: true, iconUrl: true, bannerUrl: true },
  });
}

export function updateCommunityForSetImage(
  communityId: string,
  field: 'iconUrl' | 'bannerUrl',
  url: string,
  userId: string,
) {
  return prisma.community.update({
    where: { id: communityId },
    data: { [field]: url },
    include: {
      creator: {
        select: {
          id: true,
          username: true,
          displayName: true,
          avatarUrl: true,
        },
      },
      ...membershipInclude(userId),
    },
  });
}

export function listCommunities(
  where: any,
  orderBy: any,
  limit: number,
  cursor: string | undefined,
  viewerId: string | undefined,
) {
  return prisma.community.findMany({
    where,
    orderBy,
    take: limit + 1,
    cursor: cursor ? { id: cursor } : undefined,
    include: {
      creator: {
        select: {
          id: true,
          username: true,
          displayName: true,
          avatarUrl: true,
        },
      },
      ...membershipInclude(viewerId),
    },
  });
}

export function listCommunitiesForByIds(ids: string[], viewerId: string | undefined) {
  return prisma.community.findMany({
    where: { id: { in: ids } },
    include: {
      creator: { select: { id: true, username: true, displayName: true, avatarUrl: true } },
      ...membershipInclude(viewerId),
    },
  });
}

export function findCommunityForJoinCommunity(communityId: string) {
  return prisma.community.findUnique({
    where: { id: communityId },
    select: { creatorId: true, isPublic: true },
  });
}

export function findCommunityBan(communityId: string, userId: string) {
  return prisma.communityBan.findUnique({
    where: { communityId_userId: { communityId, userId } },
  });
}

export function upsertCommunityMember(communityId: string, userId: string) {
  return prisma.communityMember.upsert({
    where: { communityId_userId: { communityId, userId } },
    create: { communityId, userId },
    update: {},
  });
}

export function deleteManyCommunityMembers(communityId: string, userId: string) {
  return prisma.communityMember.deleteMany({
    where: { communityId, userId },
  });
}

export function findCommunityBanForBanUserFromCommunity(communityId: string, targetUserId: string) {
  return prisma.communityBan.findUnique({
    where: {
      communityId_userId: {
        communityId,
        userId: targetUserId,
      },
    },
  });
}

export function createCommunityBan(communityId: string, targetUserId: string, reason: string) {
  return prisma.communityBan.create({
    data: {
      communityId,
      userId: targetUserId,
      reason,
    },
  });
}

export function deleteManyCommunityMembersForBanUserFromCommunity(communityId: string, targetUserId: string) {
  return prisma.communityMember.deleteMany({
    where: { communityId, userId: targetUserId },
  });
}

export function deleteCommunityBan(banId: string) {
  return prisma.communityBan.delete({
    where: { id: banId },
  });
}

export function listCommunityBans(communityId: string) {
  return prisma.communityBan.findMany({
    where: { communityId },
    include: {
      user: {
        select: {
          id: true,
          username: true,
          displayName: true,
          avatarUrl: true,
          createdAt: true,
        },
      },
    },
    orderBy: { createdAt: 'desc' },
  });
}
