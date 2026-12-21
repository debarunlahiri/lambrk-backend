import { prisma } from '../../../config/prisma';

export function listStories() {
  return prisma.story.findMany({
    where: { expiresAt: { lte: new Date() } },
    select: { id: true, mediaUrl: true },
    take: 200,
  });
}

export function deleteManyStories(gone: { id: string; mediaUrl: string }[]) {
  return prisma.story.deleteMany({ where: { id: { in: gone.map((s) => s.id) } } });
}
