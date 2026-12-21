import { prisma } from '../../../config/prisma';
import { member } from './selects';

export function listGroupJoinRequests(conversationId: string) {
  return prisma.groupJoinRequest.findMany({
    where: { conversationId: conversationId, user: { isBanned: false } },
    orderBy: { createdAt: 'asc' },
    take: 100,
    select: { user: { select: member } },
  });
}

export function findGroupJoinRequest(key: { conversationId: string; userId: string }) {
  return prisma.groupJoinRequest.findUnique({
    where: { conversationId_userId: key },
  });
}

export function createManyConversationMembers(key: { conversationId: string; userId: string }) {
  return prisma.conversationMember.createMany({
    // What was said before they joined stays out of their history.
    data: [{ ...key, clearedAt: new Date() }],
    skipDuplicates: true,
  });
}

export function deleteManyGroupJoinRequests(key: { conversationId: string; userId: string }) {
  return prisma.groupJoinRequest.deleteMany({ where: key });
}

export function listGroupBlocks(conversationId: string, ids: string[]) {
  return prisma.groupBlock.findMany({
    where: { conversationId: conversationId, userId: { in: ids } },
    select: { userId: true },
  });
}

export function createManyConversationMembersForAddMembers(wanted: string[], conversationId: string, now: Date) {
  return prisma.conversationMember.createMany({
    data: wanted.map((id) => ({
      conversationId: conversationId,
      userId: id,
      clearedAt: now,
    })),
    skipDuplicates: true,
  });
}

export function deleteManyGroupJoinRequestsForAddMembers(conversationId: string, wanted: string[]) {
  return prisma.groupJoinRequest.deleteMany({
    where: { conversationId: conversationId, userId: { in: wanted } },
  });
}

export function deleteConversationMember(targetId: string) {
  return prisma.conversationMember.delete({ where: { id: targetId } });
}

export function deleteManyCreatorRemovalVotes(conversationId: string, targetUserId: string) {
  return prisma.creatorRemovalVote.deleteMany({
    where: { conversationId: conversationId, voterId: targetUserId },
  });
}

export function upsertCreatorRemovalVote(key: { conversationId: string; voterId: string }) {
  return prisma.creatorRemovalVote.upsert({
    where: { conversationId_voterId: key },
    create: key,
    update: {},
  });
}

export function deleteManyCreatorRemovalVotesForVoteForCreator(key: { conversationId: string; voterId: string }) {
  return prisma.creatorRemovalVote.deleteMany({ where: key });
}

export function updateConversation(id: string, title: any) {
  return prisma.conversation.update({ where: { id }, data: { title } });
}

export function updateConversationForUpdateGroupIcon(conversationId: string, iconUrl: string) {
  return prisma.conversation.update({
    where: { id: conversationId },
    data: { iconUrl },
  });
}

export function updateConversationMember(targetId: string, admin: boolean) {
  return prisma.conversationMember.update({
    where: { id: targetId },
    data: { isAdmin: admin },
  });
}
