import { prisma } from '../../../config/prisma';
import { notHidden, messageInclude } from './selects';

export function listMessages(
  conversationId: string,
  userId: string,
  clearedAt: Date | null,
  limit: number,
  cursor: string | undefined,
) {
  return prisma.message.findMany({
    where: {
      conversationId: conversationId,
      ...notHidden(userId),
      ...(clearedAt ? { createdAt: { gt: clearedAt } } : {}),
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    include: messageInclude,
  });
}

export function findConversationMember(id: string, userId: string) {
  return prisma.conversationMember.findUnique({
    where: {
      conversationId_userId: { conversationId: id, userId },
    },
    select: { user: { select: { username: true } } },
  });
}

export function findConversationMemberForGetReplySuggestions(id: string, userId: string) {
  return prisma.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId: id, userId } },
    select: { conversation: { select: { id: true, isGroup: true, encrypted: true } } },
  });
}

export function countMessages(id: string, since: Date) {
  return prisma.message.count({
    where: { conversationId: id, isDeleted: false, createdAt: { gte: since } },
  });
}

export function listMessagesForGetReplySuggestions(id: string, since: Date) {
  return prisma.message.findMany({
    where: { conversationId: id, isDeleted: false, createdAt: { gte: since } },
    orderBy: { createdAt: 'desc' },
    take: 12,
    select: { id: true, senderId: true, type: true, content: true },
  });
}

export function listMessagesForListMedia(conversationId: string, userId: string, clearedAt: Date | null) {
  return prisma.message.findMany({
    where: {
      conversationId: conversationId,
      isDeleted: false,
      type: { in: ['IMAGE', 'GIF', 'VIDEO', 'FILE'] },
      ...notHidden(userId),
      ...(clearedAt ? { createdAt: { gt: clearedAt } } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: 60,
    include: messageInclude,
  });
}

export function findFirstMessage(replyTo: any, conversationId: string) {
  return prisma.message.findFirst({
    where: {
      id: String(replyTo),
      conversationId: conversationId,
      isDeleted: false,
    },
  });
}

export function updateManyMessages(conversationId: string, userId: string, now: Date) {
  return prisma.message.updateMany({
    where: {
      conversationId: conversationId,
      senderId: userId,
      type: 'LIVE_LOCATION',
      liveUntil: { gt: now },
    },
    data: { liveUntil: now },
  });
}

export function updateManyConversationMembers(id: string, userId: string) {
  return prisma.conversationMember.updateMany({
    where: { conversationId: id, userId: userId },
    data: { lastReadAt: new Date() },
  });
}

export function updateManyConversationMembersForMuteConversation(
  id: string,
  userId: string,
  muted: boolean,
  mutedUntil: Date | null,
) {
  return prisma.conversationMember.updateMany({
    where: { conversationId: id, userId: userId },
    data: { mutedAt: muted ? new Date() : null, mutedUntil },
  });
}

export function upsertConversationReport(
  key: { conversationId: string; reporterId: string },
  reportedUserId: string | null,
  reason: string,
) {
  return prisma.conversationReport.upsert({
    where: { conversationId_reporterId: key },
    create: { ...key, reportedUserId, reason },
    update: { reason, status: 'pending' },
  });
}

export function upsertGroupBlock(block: { conversationId: string; userId: string }) {
  return prisma.groupBlock.upsert({ where: { conversationId_userId: block }, create: block, update: {} });
}

export function updateManyConversationMembersForClearConversation(id: string, userId: string, now: Date) {
  return prisma.conversationMember.updateMany({
    where: { conversationId: id, userId: userId },
    data: { clearedAt: now, lastReadAt: now },
  });
}

export function deleteManyConversationMembers(conversationId: string, userId: string) {
  return prisma.conversationMember.deleteMany({
    where: { conversationId: conversationId, userId: userId },
  });
}

export function deleteManyCreatorRemovalVotes(conversationId: string, userId: string, createdById: string) {
  return prisma.creatorRemovalVote.deleteMany({
    where: {
      conversationId: conversationId,
      ...(userId === createdById ? {} : { voterId: userId }),
    },
  });
}

export function listMessagesForLeaveGroup(conversationId: string) {
  return prisma.message.findMany({
    where: { conversationId: conversationId, filePath: { not: null } },
    select: { filePath: true },
  });
}

export function deleteConversation(conversationId: string) {
  return prisma.conversation.delete({ where: { id: conversationId } });
}

export function updateConversationMember(
  rest: ({
    user: {
      id: string;
      username: string;
      displayName: string | null;
      avatarUrl: string | null;
      lastSeenAt: Date | null;
    };
  } & {
    id: string;
    userId: string;
    conversationId: string;
    lastReadAt: Date;
    lastDeliveredAt: Date | null;
    mutedAt: Date | null;
    mutedUntil: Date | null;
    clearedAt: Date | null;
    isAdmin: boolean;
    joinedAt: Date;
  })[],
) {
  return prisma.conversationMember.update({
    where: { id: rest[0].id },
    data: { isAdmin: true },
  });
}

export function updateConversation(conversationId: string, communityId: string | null) {
  return prisma.conversation.update({
    where: { id: conversationId },
    data: { communityId },
  });
}

export function deleteManyGroupJoinRequests(conversationId: string) {
  return prisma.groupJoinRequest.deleteMany({
    where: { conversationId: conversationId },
  });
}

export function findConversation(id: string) {
  return prisma.conversation.findUnique({
    where: { id: id },
    select: {
      id: true,
      title: true,
      isGroup: true,
      createdById: true,
      communityId: true,
      members: { select: { userId: true, isAdmin: true } },
    },
  });
}

export function deleteManyGroupBlocks(foundId: string, userId: string) {
  return prisma.groupBlock.deleteMany({ where: { conversationId: foundId, userId } });
}

export function findGroupJoinRequest(key: { conversationId: string; userId: string }) {
  return prisma.groupJoinRequest.findUnique({
    where: { conversationId_userId: key },
  });
}

export function createGroupJoinRequest(key: { conversationId: string; userId: string }) {
  return prisma.groupJoinRequest.create({ data: key });
}

export function deleteManyGroupJoinRequestsForCancelJoinRequest(id: string, userId: string) {
  return prisma.groupJoinRequest.deleteMany({
    where: { conversationId: id, userId: userId },
  });
}
