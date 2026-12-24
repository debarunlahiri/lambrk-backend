import { Prisma } from '@prisma/client';

import { prisma } from '../../../config/prisma';

export function listAndCountCrashes(
  where: Prisma.CrashReportWhereInput,
  orderBy: any[],
  limit: number,
  offset: number,
) {
  return prisma.$transaction([
    prisma.crashReport.findMany({
      where,
      orderBy,
      take: limit,
      skip: offset,
      include: { user: { select: { id: true, username: true, displayName: true, avatarUrl: true } } },
    }),
    prisma.crashReport.count({ where }),
  ]);
}
