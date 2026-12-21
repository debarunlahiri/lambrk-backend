import { prisma } from '../../../config/prisma';
import { notHidden, messageInclude } from './selects';

export function findFirstMessage(messageId: string, userId: string) {
  return prisma.message.findFirst({
    where: {
      id: messageId,
      isDeleted: false,
      ...notHidden(userId),
      conversation: { members: { some: { userId } } },
    },
  });
}

export function findFirstMessageForMoveShare(where: {
  id: string;
  senderId: string;
  type: 'LIVE_LOCATION';
  isDeleted: boolean;
  liveUntil: { gt: Date };
  conversation: { members: { some: { userId: string } } };
}) {
  return prisma.message.findFirst({ where, select: { content: true, conversationId: true } });
}

export function updateManyMessages(
  where: {
    id: string;
    senderId: string;
    type: 'LIVE_LOCATION';
    isDeleted: boolean;
    liveUntil: { gt: Date };
    conversation: { members: { some: { userId: string } } };
  },
  moved:
    | { content: string; speed: null }
    | { speed: number | null; latitude: number; longitude: number; content?: undefined },
  at: Date,
) {
  return prisma.message.updateMany({ where, data: { ...moved, locationUpdatedAt: at } });
}

export function findFirstMessageForGetAttachment(messageId: string, userId: string) {
  return prisma.message.findFirst({
    where: {
      id: messageId,
      isDeleted: false,
      conversation: { members: { some: { userId } } },
    },
  });
}

export function findFirstMessageForDeleteMessage(messageId: string, userId: string) {
  return prisma.message.findFirst({
    where: { id: messageId, senderId: userId },
  });
}

export function updateMessage(mId: string) {
  return prisma.message.update({
    where: { id: mId },
    data: {
      isDeleted: true,
      content: '',
      filePath: null,
      fileName: null,
      latitude: null,
      longitude: null,
      liveUntil: null,
    },
  });
}

export function deleteManyMessageReactions(mId: string) {
  return prisma.messageReaction.deleteMany({ where: { messageId: mId } });
}

export function findFirstMessageForEditMessage(messageId: string, userId: string) {
  return prisma.message.findFirst({
    where: { id: messageId, senderId: userId },
    select: { conversation: { select: { id: true, encrypted: true } } },
  });
}

export function updateManyMessagesForEditMessage(messageId: string, userId: string, content: any) {
  return prisma.message.updateMany({
    where: {
      id: messageId,
      senderId: userId,
      type: 'TEXT',
      isDeleted: false,
      conversation: { members: { some: { userId } } },
    },
    data: { content, editedAt: new Date() },
  });
}

export function findFirstMessageForHideMessage(messageId: string, userId: string) {
  return prisma.message.findFirst({
    where: {
      id: messageId,
      conversation: { members: { some: { userId } } },
    },
  });
}

export function upsertMessageHidden(mId: string, userId: string) {
  return prisma.messageHidden.upsert({
    where: { messageId_userId: { messageId: mId, userId } },
    create: { messageId: mId, userId },
    update: {},
  });
}

export function deleteManyMessageReactionsForReactToMessage(mId: string, userId: string) {
  return prisma.messageReaction.deleteMany({
    where: { messageId: mId, userId },
  });
}

export function upsertMessageReaction(mId: string, userId: string, emoji: string) {
  return prisma.messageReaction.upsert({
    where: { messageId_userId: { messageId: mId, userId } },
    create: { messageId: mId, userId, emoji },
    update: { emoji },
  });
}

export function getMessage(foundId: string) {
  return prisma.message.findUniqueOrThrow({ where: { id: foundId }, include: messageInclude });
}

export function updateManyMessagesForStopLiveLocation(messageId: string, userId: string) {
  return prisma.message.updateMany({
    where: {
      id: messageId,
      senderId: userId,
      type: 'LIVE_LOCATION',
      liveUntil: { gt: new Date() },
    },
    data: { liveUntil: new Date() },
  });
}
