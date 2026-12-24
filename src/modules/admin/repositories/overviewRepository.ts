import { prisma } from '../../../config/prisma';

export function countEverything(since7d: Date, since24h: Date) {
  return prisma.$transaction([
    prisma.user.count(),
    prisma.user.count({ where: { createdAt: { gte: since7d } } }),
    prisma.user.count({ where: { isBanned: true } }),
    prisma.user.count({ where: { lastSeenAt: { gte: since24h } } }),
    prisma.post.count({ where: { isDeleted: false } }),
    prisma.comment.count({ where: { isDeleted: false } }),
    prisma.moderationFlag.count({ where: { status: 'open' } }),
    prisma.report.count({ where: { status: 'pending' } }),
    prisma.conversationReport.count({ where: { status: 'pending' } }),
    prisma.safetyReport.count({ where: { status: 'pending' } }),
    prisma.crashReport.count({ where: { createdAt: { gte: since24h } } }),
  ]);
}

export function listSignupTimes(since: Date) {
  return prisma.user.findMany({ where: { createdAt: { gte: since } }, select: { createdAt: true } });
}
