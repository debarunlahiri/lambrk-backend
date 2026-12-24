import { prisma } from '../../../config/prisma';

export function listKeys() {
  return prisma.apiKey.findMany({
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      name: true,
      prefix: true,
      scopes: true,
      createdAt: true,
      expiresAt: true,
      lastUsedAt: true,
      revokedAt: true,
    },
  });
}

export function createKey(data: {
  name: string;
  prefix: string;
  keyHash: string;
  scopes: string[];
  expiresAt: Date | null;
}) {
  return prisma.apiKey.create({ data, select: { id: true } });
}

export function findByHash(keyHash: string) {
  return prisma.apiKey.findUnique({ where: { keyHash } });
}

export function revokeKey(id: string) {
  return prisma.apiKey.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date() } });
}

export function markUsed(id: string) {
  return prisma.apiKey.update({ where: { id }, data: { lastUsedAt: new Date() } });
}
