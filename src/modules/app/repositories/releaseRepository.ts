import { prisma } from '../../../config/prisma';

export function findDataMigration(name: string) {
  return prisma.dataMigration.findUnique({ where: { name } });
}

export function createDataMigration(name: string) {
  return prisma.dataMigration.create({ data: { name } });
}
