import { prisma } from '../../../config/prisma';
import { Prisma } from '@prisma/client';

export function findAdminFile(id: string) {
  return prisma.adminFile.findUnique({ where: { id } });
}

export function findAdmin(email: string) {
  return prisma.admin.findUnique({ where: { email } });
}

export function listAdminFiles(
  where:
    | {
        OR: (
          | { originalName: { contains: string; mode: 'insensitive' }; description?: undefined }
          | { description: { contains: string; mode: 'insensitive' }; originalName?: undefined }
        )[];
      }
    | { OR?: undefined },
  limit: number,
  offset: number,
) {
  return prisma.adminFile.findMany({ where, orderBy: { createdAt: 'desc' }, take: limit, skip: offset });
}

export function countAdminFiles(
  where:
    | {
        OR: (
          | { originalName: { contains: string; mode: 'insensitive' }; description?: undefined }
          | { description: { contains: string; mode: 'insensitive' }; originalName?: undefined }
        )[];
      }
    | { OR?: undefined },
) {
  return prisma.adminFile.count({ where });
}

export function aggregateAdminFiles(
  where:
    | {
        OR: (
          | { originalName: { contains: string; mode: 'insensitive' }; description?: undefined }
          | { description: { contains: string; mode: 'insensitive' }; originalName?: undefined }
        )[];
      }
    | { OR?: undefined },
) {
  return prisma.adminFile.aggregate({ where, _sum: { size: true } });
}

export function createAdminFile(data: Prisma.AdminFileCreateArgs['data']) {
  return prisma.adminFile.create({
    data: data,
  });
}

export function deleteAdminFile(fId: string) {
  return prisma.adminFile.delete({ where: { id: fId } });
}

export function listModerationFlags(where: any) {
  return prisma.moderationFlag.findMany({
    where,
    // The serious ones first, then the newest.
    orderBy: [{ severity: 'asc' }, { createdAt: 'desc' }],
    take: 400,
  });
}

export function countModerationFlags(where: any) {
  return prisma.moderationFlag.count({ where });
}

export function countModerationFlagsForListModerationCases() {
  return prisma.moderationFlag.count({ where: { status: 'open' } });
}

export function listUsers(ids: string[]) {
  return prisma.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, username: true, displayName: true },
  });
}

export function findModerationFlag(id: string) {
  return prisma.moderationFlag.findUnique({ where: { id: id } });
}

export function updateManyPosts(targetId: string, now: Date) {
  return prisma.post.updateMany({ where: { id: targetId }, data: { isDeleted: true, deletedAt: now } });
}

export function updateManyComments(targetId: string, now: Date) {
  return prisma.comment.updateMany({ where: { id: targetId }, data: { isDeleted: true, deletedAt: now } });
}

export function deleteManyStories(targetId: string) {
  return prisma.story.deleteMany({ where: { id: targetId } });
}

export function updateManyMessages(targetId: string) {
  return prisma.message.updateMany({ where: { id: targetId }, data: { isDeleted: true } });
}

export function updateModerationFlag(flagId: string, action: string, adminId: string) {
  return prisma.moderationFlag.update({
    where: { id: flagId },
    data:
      action === 'reopen'
        ? { status: 'open', reviewedAt: null, reviewedBy: null }
        : {
            status: action === 'remove' ? 'removed' : 'dismissed',
            reviewedAt: new Date(),
            reviewedBy: adminId,
          },
  });
}
