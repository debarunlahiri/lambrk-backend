import { prisma } from '../../../config/prisma';

export function findUser(userId: string) {
  return prisma.user.findUnique({
    where: { id: userId },
    select: { notificationsSeenAt: true },
  });
}

export function countNotifications(userId: string, notificationsSeenAt: Date | null | undefined) {
  return prisma.notification.count({
    where: {
      userId: userId,
      isRead: false,
      ...(notificationsSeenAt ? { createdAt: { gt: notificationsSeenAt } } : {}),
    },
  });
}

export function updateUser(userId: string) {
  return prisma.user.update({
    where: { id: userId },
    data: { notificationsSeenAt: new Date() },
  });
}

export function updateManyNotifications(userId: string) {
  return prisma.notification.updateMany({
    where: { userId: userId, isRead: false },
    data: { isRead: true },
  });
}

export function deleteManyNotifications(id: string, userId: string) {
  return prisma.notification.deleteMany({
    where: { id: id, userId: userId },
  });
}

export function deleteManyNotificationsForClearNotifications(userId: string) {
  return prisma.notification.deleteMany({
    where: { userId: userId },
  });
}

export function upsertDeviceToken(token: string, userId: string) {
  return prisma.deviceToken.upsert({
    where: { token },
    create: { token, userId },
    update: { userId },
  });
}

export function deleteManyDeviceTokens(tokenOf: string, userId: string) {
  return prisma.deviceToken.deleteMany({
    where: { token: tokenOf, userId: userId },
  });
}
