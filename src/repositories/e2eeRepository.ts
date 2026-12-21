import { prisma } from '../config/prisma';

export function countConversationMembers(conversationId: string) {
  return prisma.conversationMember.count({
    where: { conversationId: conversationId, user: { chatKey: null } },
  });
}
