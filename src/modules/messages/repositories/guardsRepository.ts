import { prisma } from '../../../config/prisma';

export function findMessage(message: RegExpExecArray) {
  return prisma.message.findUnique({ where: { id: message[1] }, select: { conversationId: true } });
}
