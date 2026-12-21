import { prisma } from '../../../config/prisma';

export function listCommunityMembers(userId: string) {
  return prisma.communityMember.findMany({ where: { userId }, select: { communityId: true } });
}

export function listCommunityBans(userId: string) {
  return prisma.communityBan.findMany({ where: { userId }, select: { communityId: true } });
}

export function listPosts(userId: string, since: Date) {
  return prisma.post.findMany({
    where: { userId, createdAt: { gte: since }, isDeleted: false },
    orderBy: { createdAt: 'desc' },
    take: 40,
    select: { id: true },
  });
}

export function listVotes(userId: string, since: Date) {
  return prisma.vote.findMany({
    where: { userId, voteType: { gt: 0 }, createdAt: { gte: since } },
    orderBy: { createdAt: 'desc' },
    take: 60,
    select: { postId: true },
  });
}

export function listComments(userId: string, since: Date) {
  return prisma.comment.findMany({
    where: { userId, createdAt: { gte: since }, isDeleted: false },
    orderBy: { createdAt: 'desc' },
    take: 40,
    select: { postId: true },
  });
}

export function listCommunities(userId: string, have: Set<string>) {
  return prisma.community.findMany({
    where: { isPublic: true, creatorId: { not: userId }, id: { notIn: [...have] } },
    select: { id: true, _count: { select: { members: true } } },
    take: 500,
  });
}
