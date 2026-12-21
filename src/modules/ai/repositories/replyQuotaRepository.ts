import type { AiFeature } from '../types';
import { prisma } from '../../../config/prisma';

export const FEATURE_COLUMN = {
  summaries: 'aiSummariesEnabled',
  catchup: 'aiCatchupEnabled',
  search: 'aiSearchEnabled',
  recommendations: 'aiRecommendationsEnabled',
} as const;

export const FEATURE_SELECT = {
  aiSummariesEnabled: true,
  aiCatchupEnabled: true,
  aiSearchEnabled: true,
  aiRecommendationsEnabled: true,
} as const;

export function findUser(
  userId: string,
  column: 'aiSummariesEnabled' | 'aiCatchupEnabled' | 'aiSearchEnabled' | 'aiRecommendationsEnabled',
) {
  return prisma.user.findUnique({ where: { id: userId }, select: { [column]: true } as any });
}

export function updateUser(userId: string, feature: AiFeature, enabled: boolean) {
  return prisma.user.update({ where: { id: userId }, data: { [FEATURE_COLUMN[feature]]: enabled } });
}

export function findAiReplyUsage(userId: string, monthOf: string) {
  return prisma.aiReplyUsage.findUnique({
    where: { userId_month: { userId, month: monthOf } },
    select: { used: true },
  });
}

export function findUserForAiUsage(userId: string) {
  return prisma.user.findUnique({ where: { id: userId }, select: { aiRepliesEnabled: true, ...FEATURE_SELECT } });
}

export function upsertAiReplyUsage(userId: string, month: string) {
  return prisma.aiReplyUsage.upsert({
    where: { userId_month: { userId, month } },
    create: { userId, month, used: 1 },
    update: { used: { increment: 1 } },
  });
}
