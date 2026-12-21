import { prisma } from '../config/prisma';

export function findUser(authorId: string) {
  return prisma.user.findUnique({ where: { id: authorId }, select: { storyAudience: true } });
}

export function findFirstFollow(followerId: string, followingId: string) {
  return prisma.follow.findFirst({ where: { followerId, followingId }, select: { followerId: true } });
}

export function findFirstCloseFriend(authorId: string, viewerId: string) {
  return prisma.closeFriend.findFirst({
    where: { userId: authorId, friendId: viewerId },
    select: { userId: true },
  });
}
