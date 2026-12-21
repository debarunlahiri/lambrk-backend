import type { NotificationType } from '../types';
import { prisma } from '../../../config/prisma';
import { Prisma } from '@prisma/client';

/**
 * Everything that tells someone "this happened": a row for the notifications screen and a push to their phone.
 * Callers never wait on it or fail because of it.
 */

export function findUser(actorId: string) {
  return prisma.user.findUnique({
    where: { id: actorId },
    select: { username: true, displayName: true, avatarUrl: true },
  });
}

export function findFirstNotification(
  recipientId: string,
  type: NotificationType,
  username: string,
  postId: string | null,
  commentId: string | null,
) {
  return prisma.notification.findFirst({
    where: {
      userId: recipientId,
      type,
      actorUsername: username,
      postId,
      commentId,
    },
    select: { id: true, createdAt: true },
  });
}

export function deleteNotification(earlierId: string) {
  return prisma.notification.delete({ where: { id: earlierId } });
}

export function createNotification(data: Prisma.NotificationCreateArgs['data']) {
  return prisma.notification.create({
    data: data,
  });
}

export function listUsers(names: string[]) {
  return prisma.user.findMany({
    where: { username: { in: names, mode: 'insensitive' }, isBanned: false },
    select: { id: true },
  });
}

export function listDeviceTokens(userId: string) {
  return prisma.deviceToken.findMany({
    where: { userId },
    select: { token: true },
  });
}

export function deleteManyDeviceTokens(dead: string[]) {
  return prisma.deviceToken.deleteMany({ where: { token: { in: dead } } });
}
