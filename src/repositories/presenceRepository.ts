import { prisma } from '../config/prisma';

export function executeForRecord(userId: string) {
  return prisma.$executeRaw`UPDATE users SET last_seen_at = (NOW() AT TIME ZONE 'UTC') WHERE id = ${userId}`;
}
