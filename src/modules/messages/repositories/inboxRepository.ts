import { prisma } from '../../../config/prisma';
import { conversationInclude, notMuted, member } from './selects';

export function updateUser(userId: string, enabled: any) {
  return prisma.user.update({ where: { id: userId }, data: { aiRepliesEnabled: enabled } });
}

export function listConversationMembers(userId: string, keys: MapIterator<string>) {
  return prisma.conversationMember.findMany({
    where: { userId, conversationId: { in: [...keys] } },
    select: { conversationId: true },
  });
}

export function listConversations(userId: string) {
  return prisma.conversation.findMany({
    where: {
      members: { some: { userId } },
      OR: [{ isGroup: true }, { messages: { some: {} } }],
    },
    orderBy: { lastMessageAt: 'desc' },
    take: 50,
    include: conversationInclude(userId),
  });
}

export function listConversationMembersForGetUnreadCount(userId: string) {
  return prisma.conversationMember.findMany({
    where: { userId, ...notMuted() },
    select: { conversationId: true, lastReadAt: true },
  });
}

export function countMessages(userId: string, memberships: { conversationId: string; lastReadAt: Date }[]) {
  return prisma.message.count({
    where: {
      senderId: { not: userId },
      isDeleted: false,
      OR: memberships.map((m) => ({
        conversationId: m.conversationId,
        createdAt: { gt: m.lastReadAt },
      })),
    },
  });
}

export function listConversationsForListCommunityConversations(communityId: string, userId: string) {
  return prisma.conversation.findMany({
    where: { isGroup: true, communityId: communityId },
    orderBy: { lastMessageAt: 'desc' },
    take: 50,
    // Who is in a group is for its members; everyone else sees only how many.
    select: {
      id: true,
      title: true,
      iconUrl: true,
      members: { where: { userId }, select: { id: true } },
      joinRequests: { where: { userId }, select: { id: true } },
      _count: { select: { members: true } },
    },
  });
}

export function updateManyConversations(id: string, communityId: string) {
  return prisma.conversation.updateMany({
    where: { id: id, communityId: communityId },
    data: { communityId: null },
  });
}

export function deleteManyGroupJoinRequests(id: string) {
  return prisma.groupJoinRequest.deleteMany({
    where: { conversationId: id },
  });
}

export function listFollows(userId: string) {
  return prisma.follow.findMany({
    where: { followerId: userId },
    select: { followingId: true },
    take: 500,
  });
}

export function listFollowsForSearchPeople(userId: string) {
  return prisma.follow.findMany({
    where: { followingId: userId },
    select: { followerId: true },
    take: 500,
  });
}

export function listConversationsForSearchPeople(userId: string, recent: { createdAt: { gt: Date } }) {
  return prisma.conversation.findMany({
    where: {
      isGroup: false,
      members: { some: { userId } },
      messages: { some: {} },
    },
    select: {
      members: { select: { userId: true } },
      _count: { select: { messages: { where: recent } } },
    },
    take: 200,
  });
}

export function listComments(recent: { createdAt: { gt: Date } }, userId: string) {
  return prisma.comment.findMany({
    where: { ...recent, userId, post: { userId: { not: userId } } },
    select: { post: { select: { userId: true } } },
    take: 500,
  });
}

export function listCommentsForSearchPeople(recent: { createdAt: { gt: Date } }, userId: string) {
  return prisma.comment.findMany({
    where: { ...recent, userId: { not: userId }, post: { userId } },
    select: { userId: true },
    take: 500,
  });
}

export function listVotes(recent: { createdAt: { gt: Date } }, userId: string) {
  return prisma.vote.findMany({
    where: {
      ...recent,
      userId,
      voteType: 1,
      post: { userId: { not: userId } },
    },
    select: { post: { select: { userId: true } } },
    take: 500,
  });
}

export function listVotesForSearchPeople(recent: { createdAt: { gt: Date } }, userId: string) {
  return prisma.vote.findMany({
    where: {
      ...recent,
      userId: { not: userId },
      voteType: 1,
      post: { userId },
    },
    select: { userId: true },
    take: 500,
  });
}

export function listUsers(ranked: string[]) {
  return prisma.user.findMany({
    where: { id: { in: ranked }, isBanned: false },
    select: { ...member, hideFromMutualList: true },
  });
}

export function upsertConversation(directKey: string, userId: string, otherId: string) {
  return prisma.conversation.upsert({
    where: { directKey },
    create: {
      directKey,
      createdById: userId,
      members: { create: [{ userId }, { userId: otherId }] },
    },
    update: {},
    include: conversationInclude(userId),
  });
}

export function createConversation(title: any, communityId: string | null, userId: string, ids: string[]) {
  return prisma.conversation.create({
    data: {
      isGroup: true,
      title: title || null,
      communityId,
      createdById: userId,
      members: { create: [userId, ...ids].map((id) => ({ userId: id })) },
    },
    include: conversationInclude(userId),
  });
}
