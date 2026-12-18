import { prisma } from "../../config/prisma";

/**
 * Each user gets this many AI-written suggested replies a month (UTC calendar month). One is used each time
 * the AI writes replies for a message that user received; once they are gone the app shows its basic replies.
 */
export const AI_REPLIES_PER_MONTH = 200;

const monthOf = (d = new Date()) => d.toISOString().slice(0, 7);

export async function aiUsage(userId: string) {
  const [row, user] = await Promise.all([
    prisma.aiReplyUsage.findUnique({
      where: { userId_month: { userId, month: monthOf() } },
      select: { used: true },
    }),
    prisma.user.findUnique({ where: { id: userId }, select: { aiRepliesEnabled: true } }),
  ]);
  const now = new Date();
  return {
    used: Math.min(row?.used ?? 0, AI_REPLIES_PER_MONTH),
    limit: AI_REPLIES_PER_MONTH,
    enabled: user?.aiRepliesEnabled ?? true,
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
