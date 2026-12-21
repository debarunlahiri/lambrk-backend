import { prisma } from '../../../config/prisma';
import { Prisma } from '@prisma/client';

export function createCrashReport(data: Prisma.CrashReportCreateArgs['data']) {
  return prisma.crashReport.create({
    data: data,
  });
}
