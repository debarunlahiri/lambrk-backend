import { Prisma } from '@prisma/client';

import { prisma } from '../../../config/prisma';

const names = { select: { id: true, username: true, displayName: true, avatarUrl: true } };

export function listPostReports(where: Prisma.ReportWhereInput, orderBy: any[], take: number, skip: number) {
  return prisma.$transaction([
    prisma.report.findMany({
      where,
      orderBy,
      take,
      skip,
      include: {
        reporter: names,
        post: {
          select: { id: true, caption: true, imageUrl: true, thumbnailUrl: true, isDeleted: true, user: names },
        },
      },
    }),
    prisma.report.count({ where }),
  ]);
}

export function listChatReports(
  where: Prisma.ConversationReportWhereInput,
  orderBy: any[],
  take: number,
  skip: number,
) {
  return prisma.$transaction([
    prisma.conversationReport.findMany({ where, orderBy, take, skip }),
    prisma.conversationReport.count({ where }),
  ]);
}

export function listSafetyReports(where: Prisma.SafetyReportWhereInput, orderBy: any[], take: number, skip: number) {
  return prisma.$transaction([
    prisma.safetyReport.findMany({
      where,
      orderBy,
      take,
      skip,
      include: {
        attachments: {
          select: { id: true, originalName: true, mimeType: true, size: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    }),
    prisma.safetyReport.count({ where }),
  ]);
}

export function listNames(ids: string[]) {
  return prisma.user.findMany({ where: { id: { in: ids } }, ...names });
}

/** The accounts whose username contains [username], for records that only keep an id. */
export async function findIdsByUsername(username: string) {
  const users = await prisma.user.findMany({
    where: { username: { contains: username, mode: 'insensitive' } },
    select: { id: true },
    take: 500,
  });
  return users.map((u) => u.id);
}

export function setPostReportStatus(id: string, status: string) {
  return prisma.report.updateMany({ where: { id }, data: { status, reviewedAt: new Date() } });
}

export function setChatReportStatus(id: string, status: string) {
  return prisma.conversationReport.updateMany({ where: { id }, data: { status } });
}

export function setSafetyReportStatus(id: string, status: string) {
  return prisma.safetyReport.updateMany({ where: { id }, data: { status, reviewedAt: new Date() } });
}

export function removeReportedPost(reportId: string) {
  return prisma.post.updateMany({
    where: { reports: { some: { id: reportId } } },
    data: { isDeleted: true, deletedAt: new Date() },
  });
}

export function findSafetyAttachment(id: string) {
  return prisma.safetyAttachment.findUnique({ where: { id } });
}
