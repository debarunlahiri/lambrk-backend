import { prisma } from '../../../config/prisma';

export function findFirstPost(postId: string) {
  return prisma.post.findFirst({
    where: { id: postId, isDeleted: false },
    select: { userId: true, caption: true, altText: true, updatedAt: true },
  });
}

export function findConversationMember(conversationId: string, userId: string) {
  return prisma.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId, userId } },
    select: { clearedAt: true },
  });
}

export function listMessages(conversationId: string, userId: string, clearedAt: Date | null, n: number) {
  return prisma.message.findMany({
    where: {
      conversationId,
      senderId: { not: userId },
      isDeleted: false,
      ...(clearedAt ? { createdAt: { gt: clearedAt } } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: n,
    select: { id: true, type: true, content: true, sender: { select: { displayName: true, username: true } } },
  });
}
