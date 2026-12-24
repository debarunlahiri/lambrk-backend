import { prisma } from '../../../config/prisma';
import { Prisma } from '@prisma/client';

export function findAdminFile(id: string) {
  return prisma.adminFile.findUnique({ where: { id } });
}

export function findAdmin(email: string) {
  return prisma.admin.findUnique({ where: { email } });
}

/** The names and notes of admin uploads, which are stored under made-up file names. */
export function listAdminFileRecords() {
  return prisma.adminFile.findMany({
    select: { id: true, storedName: true, originalName: true, mimeType: true, description: true },
  });
}

export function createAdminFile(data: Prisma.AdminFileCreateArgs['data']) {
  return prisma.adminFile.create({
    data: data,
  });
}

export function deleteAdminFile(fId: string) {
  return prisma.adminFile.delete({ where: { id: fId } });
}

/** Just enough of every match to put them in order; the page asked for is then read in full. */
export function listModerationFlagKeys(where: Prisma.ModerationFlagWhereInput, orderBy: any[]) {
  return prisma.moderationFlag.findMany({ where, orderBy, select: { id: true, severity: true } });
}

export function listModerationFlagsById(ids: string[]) {
  return prisma.moderationFlag.findMany({ where: { id: { in: ids } } });
}

export function findUserIdsByUsername(username: string) {
  return prisma.user.findMany({
    where: { username: { contains: username, mode: 'insensitive' } },
    select: { id: true },
    take: 500,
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
    select: { id: true, username: true, displayName: true, avatarUrl: true },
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
