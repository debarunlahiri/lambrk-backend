import { prisma } from '../../../config/prisma';
import { conversationInclude, person, messageInclude } from './selects';

export function findFirstConversation(conversationId: string, userId: string) {
  return prisma.conversation.findFirst({
    where: { id: conversationId, members: { some: { userId } } },
    include: conversationInclude(userId),
  });
}

export function listUsers(usernames: string[]) {
  return prisma.user.findMany({
    where: { username: { in: usernames }, isBanned: false },
    select: person,
  });
}

export function transactionForPost(
  data: Record<string, any>,
  conversationId: string,
  senderId: string,
  createdAt: Date,
) {
  return prisma.$transaction([
    prisma.message.create({
      data: { content: '', ...data, conversationId, senderId, createdAt },
      include: messageInclude,
    }),
    prisma.conversation.update({
      where: { id: conversationId },
      data: { lastMessageAt: createdAt },
    }),
    prisma.conversationMember.updateMany({
      where: { conversationId, userId: senderId },
      data: { lastReadAt: createdAt },
    }),
  ]);
}

export function listFollows(userId: string, ids: string[]) {
  return prisma.follow.findMany({
    where: {
      OR: [
        { followerId: userId, followingId: { in: ids } },
        { followingId: userId, followerId: { in: ids } },
      ],
    },
    select: { followerId: true, followingId: true },
  });
}

export function listMessages(ids: string[], userId: string) {
  return prisma.message.findMany({
    where: {
      senderId: { in: ids },
      conversation: { isGroup: false, members: { some: { userId } } },
    },
    distinct: ['senderId'],
    select: { senderId: true },
  });
}

export function findConversation(conversationId: string, actorId: string) {
  return prisma.conversation.findUnique({
    where: { id: conversationId },
    include: conversationInclude(actorId),
  });
}

export function transactionForSettleCreatorVote(
  conversationId: string,
  creatorId: string,
  rest: ({
    user: {
      id: string;
      username: string;
      displayName: string | null;
      avatarUrl: string | null;
      lastSeenAt: Date | null;
    };
  } & {
    id: string;
    userId: string;
    conversationId: string;
    lastReadAt: Date;
    lastDeliveredAt: Date | null;
    mutedAt: Date | null;
    mutedUntil: Date | null;
    clearedAt: Date | null;
    isAdmin: boolean;
    joinedAt: Date;
  })[],
) {
  return prisma.$transaction([
    prisma.conversationMember.deleteMany({
      where: { conversationId, userId: creatorId },
    }),
    prisma.creatorRemovalVote.deleteMany({ where: { conversationId } }),
    // Voted out for good: adding them again doesn't bring the protection back.
    prisma.conversation.update({
      where: { id: conversationId },
      data: { createdById: '' },
    }),
    // A group always has an admin: the longest-standing member takes over.
    ...(rest.some((m) => m.isAdmin)
      ? []
      : [
          prisma.conversationMember.update({
            where: { id: rest[0].id },
            data: { isAdmin: true },
          }),
        ]),
  ]);
}

export function findCommunity(communityId: string, userId: string) {
  return prisma.community.findUnique({
    where: { id: communityId },
    select: {
      id: true,
      creatorId: true,
      members: { where: { userId }, select: { id: true } },
      bans: { where: { userId }, select: { id: true } },
    },
  });
}
