import { prisma } from '../config/prisma';

export function listPosts() {
  return prisma.post.findMany({ where: { shortCode: null }, select: { id: true }, take: 500 });
}

export function executeForBackfillShortCodes(newShortCode: string, id: string) {
  return prisma.$executeRaw`UPDATE posts SET short_code = ${newShortCode} WHERE id = ${id} AND short_code IS NULL`;
}
