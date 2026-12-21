import { prisma } from '../config/prisma';

export function listConversationMembers(others: string[], userId: string) {
  return prisma.conversationMember.findMany({
    where: { userId: { in: others }, conversation: { members: { some: { userId } } } },
    select: { userId: true },
    distinct: ['userId'],
  });
}

export function listConversationMembersForEmitToConversation(conversationId: string) {
  return prisma.conversationMember.findMany({
    where: { conversationId },
    select: { userId: true },
  });
}
