import { prisma } from '../../../config/prisma';

export function findSecurityCode(where: { userAId_userBId: { userAId: string; userBId: string } }) {
  return prisma.securityCode.findUnique({ where });
}

export function upsertSecurityCode(
  where: { userAId_userBId: { userAId: string; userBId: string } },
  aId: string,
  bId: string,
  data: { code: string; publicKeyA: string; publicKeyB: string },
) {
  return prisma.securityCode.upsert({ where, create: { userAId: aId, userBId: bId, ...data }, update: data });
}

export function listChatKeies(userId: string) {
  return prisma.chatKey.findMany({
    where: {
      userId: { not: userId },
      user: { conversations: { some: { conversation: { members: { some: { userId } } } } } },
    },
    select: { userId: true, publicKey: true },
  });
}

export function findFirstConversation(conversationId: string, userId: string) {
  return prisma.conversation.findFirst({
    where: { id: conversationId, members: { some: { userId } } },
    select: {
      id: true,
      isGroup: true,
      encrypted: true,
      members: {
        select: {
          userId: true,
          isAdmin: true,
          joinedAt: true,
          clearedAt: true,
          user: { select: { username: true, displayName: true, chatKey: { select: { publicKey: true } } } },
        },
      },
    },
  });
}

export function findUserForKeyReset(userId: string) {
  return prisma.user.findUnique({
    where: { id: userId },
    select: {
      username: true,
      displayName: true,
      email: true,
      emailVerifiedAt: true,
      firebaseUid: true,
      password: true,
    },
  });
}

export function findChatKey(userId: string) {
  return prisma.chatKey.findUnique({ where: { userId: userId } });
}

export function findChatKeyForSaveMyKeys(userId: string) {
  return prisma.chatKey.findUnique({ where: { userId } });
}

export function transactionForSaveMyKeys(
  userId: string,
  publicKey: string,
  backup: string | null,
  device: { device: string | null; osVersion: string | null; appVersion: string | null },
  events: string[],
  changed: boolean,
  beforePublicKey: string | undefined,
  ip: string | undefined,
) {
  return prisma.$transaction([
    prisma.chatKey.upsert({
      where: { userId },
      create: { userId, publicKey, backup, ...device },
      update: { publicKey, backup, ...device },
    }),
    prisma.encryptionEvent.createMany({
      data: events.map((type) => ({
        userId,
        type,
        publicKey,
        previousPublicKey: changed ? (beforePublicKey ?? null) : null,
        hasBackup: !!backup,
        ip: ip ?? null,
        ...device,
      })),
    }),
  ]);
}

export function transactionForSaveConversationKeys(
  conversationId: string,
  enabled: boolean,
  userId: string,
  ip: string | undefined,
  deviceOf: { device: string | null; osVersion: string | null; appVersion: string | null },
) {
  return prisma.$transaction([
    prisma.conversation.update({ where: { id: conversationId }, data: { encrypted: enabled } }),
    prisma.encryptionEvent.create({
      data: {
        userId,
        type: enabled ? 'ENCRYPTION_ON' : 'ENCRYPTION_OFF',
        conversationId: conversationId,
        ip: ip ?? null,
        ...deviceOf,
      },
    }),
  ]);
}

export function listKeyReplacements(userIds: string[], since: Date) {
  return prisma.encryptionEvent.findMany({
    where: { userId: { in: userIds }, type: 'KEY_REPLACED', createdAt: { gte: since } },
    orderBy: { createdAt: 'desc' },
    take: 50,
    select: { id: true, userId: true, createdAt: true },
  });
}
