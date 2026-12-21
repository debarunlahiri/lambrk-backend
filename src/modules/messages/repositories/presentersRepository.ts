import { prisma } from '../../../config/prisma';

export function countMessages(rowId: any, viewerId: string, lastReadAt: any) {
  return prisma.message.count({
    where: {
      conversationId: rowId,
      senderId: { not: viewerId },
      isDeleted: false,
      createdAt: { gt: lastReadAt },
    },
  });
}

export function updateManyConversationMembers(userId: string) {
  return prisma.conversationMember.updateMany({
    where: { userId },
    data: { lastDeliveredAt: new Date() },
  });
}
