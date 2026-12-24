import { prisma } from '../../../config/prisma';

export function findSetting(key: string) {
  return prisma.appSetting.findUnique({ where: { key } });
}

export function saveSetting(key: string, value: string) {
  return prisma.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
}

export function findAdminById(id: string) {
  return prisma.admin.findUnique({ where: { id } });
}

export function updateAdminAccount(id: string, data: { email: string; passwordHash?: string }) {
  return prisma.admin.update({ where: { id }, data });
}
