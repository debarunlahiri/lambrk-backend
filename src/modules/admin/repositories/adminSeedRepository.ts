import { prisma } from '../../../config/prisma';

export function findAdmin(email: string) {
  return prisma.admin.findUnique({ where: { email } });
}

export function createAdmin(email: string, hash: string) {
  return prisma.admin.create({ data: { email, passwordHash: hash } });
}

export function updateAdmin(existingId: string, hash: string) {
  return prisma.admin.update({ where: { id: existingId }, data: { passwordHash: hash } });
}
