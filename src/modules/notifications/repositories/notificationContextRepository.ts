import type { About } from '../types';
import { prisma } from '../../../config/prisma';

export const ids = (values: (string | null | undefined)[]) => [...new Set(values.filter((v): v is string => !!v))];

export function listPosts(rows: About[]) {
  return prisma.post.findMany({
    where: { id: { in: ids(rows.map((r) => r.postId)) }, isDeleted: false },
    select: {
      id: true,
      caption: true,
      imageUrl: true,
      thumbnailUrl: true,
      mediaType: true,
      isLoopMix: true,
    },
  });
}

export function listComments(rows: About[]) {
  return prisma.comment.findMany({
    where: { id: { in: ids(rows.map((r) => r.commentId)) }, isDeleted: false },
    select: { id: true, content: true },
  });
}

export function listConversations(rows: About[], member: { members: { some: { userId: string } } }) {
  return prisma.conversation.findMany({
    where: { id: { in: ids(rows.map((r) => r.conversationId)) }, ...member },
    select: { id: true, title: true, isGroup: true },
  });
}

export function listMessages(rows: About[], member: { members: { some: { userId: string } } }) {
  return prisma.message.findMany({
    where: {
      id: { in: ids(rows.map((r) => r.messageId)) },
      isDeleted: false,
      conversation: member,
    },
    select: { id: true, type: true, content: true, fileName: true },
  });
}

export function findMessage(messageId: string) {
  return prisma.message.findUnique({
    where: { id: messageId },
    select: {
      id: true,
      type: true,
      content: true,
      fileName: true,
      createdAt: true,
      sender: {
        select: { username: true, displayName: true, avatarUrl: true },
      },
      conversation: {
        select: { id: true, isGroup: true, title: true, iconUrl: true },
      },
    },
  });
}
