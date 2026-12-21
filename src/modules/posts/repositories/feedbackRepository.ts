import { prisma } from '../../../config/prisma';

export function findPost(id: string) {
  return prisma.post.findUnique({
    where: { id: id },
    select: { id: true, isLoopMix: true },
  });
}

export function upsertPostFeedback(key: { userId: string; postId: string }, kind: string) {
  return prisma.postFeedback.upsert({
    where: { userId_postId: key },
    create: { ...key, kind },
    update: { kind },
  });
}

export function upsertReelView(key: { userId: string; postId: string }) {
  return prisma.reelView.upsert({
    where: { userId_postId: key },
    create: { ...key, notInterested: true },
    update: { notInterested: true },
  });
}
