import { prisma } from "../../config/prisma";

/**
 * Each user gets this many AI-written suggested replies a month (UTC calendar month). One is used each time
 * the AI writes replies for a message that user received; once they are gone the app shows its basic replies.
 */
export const AI_REPLIES_PER_MONTH = 200;

/** The AI features a user can switch off besides suggested replies. */
export type AiFeature = "summaries" | "catchup" | "search" | "recommendations";
const FEATURE_COLUMN = {
  summaries: "aiSummariesEnabled",
  catchup: "aiCatchupEnabled",
  search: "aiSearchEnabled",
  recommendations: "aiRecommendationsEnabled",
} as const;
const FEATURE_SELECT = {
  aiSummariesEnabled: true,
  aiCatchupEnabled: true,
  aiSearchEnabled: true,
  aiRecommendationsEnabled: true,
} as const;
export const isAiFeature = (v: unknown): v is AiFeature => typeof v === "string" && v in FEATURE_COLUMN;

/** Whether [userId] has [feature] switched on (it is on unless they turned it off). */
export async function aiFeatureOn(userId: string | undefined, feature: AiFeature) {
  if (!userId) return true;
  const column = FEATURE_COLUMN[feature];
  const row = await prisma.user.findUnique({ where: { id: userId }, select: { [column]: true } as any });
  return ((row as any)?.[column] ?? true) as boolean;
}

export async function setAiFeature(userId: string, feature: AiFeature, enabled: boolean) {
  await prisma.user.update({ where: { id: userId }, data: { [FEATURE_COLUMN[feature]]: enabled } });
}

const monthOf = (d = new Date()) => d.toISOString().slice(0, 7);

export async function aiUsage(userId: string) {
  const [row, user] = await Promise.all([
    prisma.aiReplyUsage.findUnique({
      where: { userId_month: { userId, month: monthOf() } },
      select: { used: true },
    }),
    prisma.user.findUnique({ where: { id: userId }, select: { aiRepliesEnabled: true, ...FEATURE_SELECT } }),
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
  await prisma.aiReplyUsage.upsert({
    where: { userId_month: { userId, month } },
    create: { userId, month, used: 1 },
    update: { used: { increment: 1 } },
  });
}
