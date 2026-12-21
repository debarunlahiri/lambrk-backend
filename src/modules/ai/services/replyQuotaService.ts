import * as replyQuotaRepo from '../repositories/replyQuotaRepository';
import { FEATURE_COLUMN } from '../repositories/replyQuotaRepository';
import type { AiFeature } from '../types';

/**
 * Each user gets this many AI-written suggested replies a month (UTC calendar month). One is used each time
 * the AI writes replies for a message that user received; once they are gone the app shows its basic replies.
 */
export const AI_REPLIES_PER_MONTH = 200;
export const isAiFeature = (v: unknown): v is AiFeature => typeof v === 'string' && v in FEATURE_COLUMN;

/** Whether [userId] has [feature] switched on (it is on unless they turned it off). */
export async function aiFeatureOn(userId: string | undefined, feature: AiFeature) {
  if (!userId) return true;
  const column = FEATURE_COLUMN[feature];
  const row = await replyQuotaRepo.findUser(userId, column);
  return ((row as any)?.[column] ?? true) as boolean;
}

export async function setAiFeature(userId: string, feature: AiFeature, enabled: boolean) {
  await replyQuotaRepo.updateUser(userId, feature, enabled);
}

const monthOf = (d = new Date()) => d.toISOString().slice(0, 7);

export async function aiUsage(userId: string) {
  const [row, user] = await Promise.all([
    replyQuotaRepo.findAiReplyUsage(userId, monthOf()),
    replyQuotaRepo.findUserForAiUsage(userId),
  ]);
  const now = new Date();
  return {
    used: Math.min(row?.used ?? 0, AI_REPLIES_PER_MONTH),
    limit: AI_REPLIES_PER_MONTH,
    enabled: user?.aiRepliesEnabled ?? true,
    features: {
      summaries: user?.aiSummariesEnabled ?? true,
      catchup: user?.aiCatchupEnabled ?? true,
      search: user?.aiSearchEnabled ?? true,
      recommendations: user?.aiRecommendationsEnabled ?? true,
    },
    resetsAt: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString(),
  };
}

export async function hasAiReplies(userId: string) {
  const { used, limit, enabled } = await aiUsage(userId);
  return enabled && used < limit;
}

/** Counts one use. Called only when the AI really produced replies. */
export async function chargeAiReply(userId: string) {
  const month = monthOf();
  await replyQuotaRepo.upsertAiReplyUsage(userId, month);
}
