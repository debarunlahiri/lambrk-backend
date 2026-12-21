import { prisma } from '../../../config/prisma';
import { SHORT_CODE } from '../../../utils/shortCode';
import { Prisma } from '@prisma/client';

export function findFirstPost(postKey: string) {
  return prisma.post.findFirst({
    where: SHORT_CODE.test(postKey) ? { shortCode: postKey } : { id: postKey },
    select: { id: true, userId: true },
  });
}

export function findFirstUser(username: string) {
  return prisma.user.findFirst({
    where: { username: { equals: username, mode: 'insensitive' } },
    select: { id: true },
  });
}

export function createLinkEvent(data: Prisma.LinkEventCreateArgs['data']) {
  return prisma.linkEvent.create({
    data: data,
  });
}
