import { prisma } from '../../../config/prisma';

export function countAdmins() {
  return prisma.admin.count();
}
