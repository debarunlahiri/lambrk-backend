import type { TargetType } from '../types';
import { prisma } from '../../../config/prisma';

export function listComments(me: string, since: Date) {
  return prisma.comment.findMany({
    where: { userId: me, createdAt: { gte: since }, isDeleted: false },
    select: { content: true },
    take: 60,
  });
}

export function listPosts(me: string, since: Date) {
  return prisma.post.findMany({
    where: { userId: me, createdAt: { gte: since }, isDeleted: false },
    select: { caption: true },
    take: 60,
  });
}

export function listMessages(me: string, since: Date) {
  return prisma.message.findMany({
    where: { senderId: me, createdAt: { gte: since }, type: 'TEXT', isDeleted: false },
    select: { content: true, conversationId: true },
    take: 200,
  });
}

export function upsertModerationFlag(
  itemType: TargetType,
  itemId: string,
  data: {
    userId: string | null;
    categories: string[];
    severity: 'low' | 'medium' | 'high';
    reason: string;
    source: string;
    excerpt: string | null;
    mediaUrl: string | null;
  },
  reported: boolean,
) {
  return prisma.moderationFlag.upsert({
    where: { targetType_targetId: { targetType: itemType, targetId: itemId } },
    create: { targetType: itemType, targetId: itemId, ...data },
    // A flag an admin has already settled is reopened only by a new report.
    update: reported ? { ...data, status: 'open', reviewedAt: null, reviewedBy: null } : { ...data },
  });
}

export function listMessagesForScreenChatReport(conversationId: string, reportedUserId: string | null) {
  return prisma.message.findMany({
    where: { conversationId, type: 'TEXT', isDeleted: false, ...(reportedUserId ? { senderId: reportedUserId } : {}) },
    orderBy: { createdAt: 'desc' },
    take: 10,
    select: { content: true },
  });
}

export function findPost(postId: string) {
  return prisma.post.findUnique({
    where: { id: postId },
    select: { userId: true, caption: true, altText: true, imageUrl: true },
  });
}
