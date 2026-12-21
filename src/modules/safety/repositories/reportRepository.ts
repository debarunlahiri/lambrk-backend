import { prisma } from '../../../config/prisma';
import { Prisma } from '@prisma/client';

export function createSafetyReport(data: Prisma.SafetyReportCreateArgs['data']) {
  return prisma.safetyReport.create({
    data: data,
  });
}
