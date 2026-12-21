import { prisma } from '../config/prisma';

export function findUser(userId: string) {
  return prisma.user.findUnique({ where: { id: userId }, select: { dateOfBirth: true } });
}
