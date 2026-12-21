import { prisma } from '../../../config/prisma';

export function findConversation(conversationId: any, senderId: any) {
  return prisma.conversation.findUnique({
    where: { id: conversationId },
    select: {
      isGroup: true,
      title: true,
      members: {
        where: { userId: { not: senderId } },
        select: {
          userId: true,
          mutedAt: true,
          mutedUntil: true,
          user: { select: { username: true } },
        },
      },
    },
  });
}

export function listMessages(conversationId: any, messageId: any) {
  return prisma.message.findMany({
    where: { conversationId: conversationId, id: { not: messageId }, type: 'TEXT', isDeleted: false },
    orderBy: { createdAt: 'desc' },
    take: 3,
    select: { content: true },
  });
}

export function listUserRestrictions(
  senderId: any,
  others: { userId: string; user: { username: string }; mutedAt: Date | null; mutedUntil: Date | null }[],
) {
  return prisma.userRestriction.findMany({
    where: {
      targetId: senderId,
      kind: { in: ['mute', 'block', 'restrict'] },
      userId: { in: others.map((m) => m.userId) },
    },
    select: { userId: true },
  });
}
