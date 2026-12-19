import { prisma } from "../../config/prisma";

/** The charts cover this many days, today included. */
export const DAYS = 14;

export interface Day {
  date: string;
  views: number;
  watchMs: number;
  likes: number;
  comments: number;
}

const key = (date: Date) => date.toISOString().slice(0, 10);

/** One entry per day, oldest first, with zeros where nothing happened. The creator's own activity is left out. */
export async function dailySeries(postIds: string[], creatorId: string, now = new Date()): Promise<Day[]> {
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (DAYS - 1)));
  const days: Day[] = Array.from({ length: DAYS }, (_, i) => ({
    date: key(new Date(from.getTime() + i * 86_400_000)),
    views: 0,
    watchMs: 0,
    likes: 0,
    comments: 0,
  }));
  if (!postIds.length) return days;
  const byDate = new Map(days.map((day) => [day.date, day]));
  const where = { postId: { in: postIds }, createdAt: { gte: from }, userId: { not: creatorId } };
  const [watched, likes, comments] = await Promise.all([
    prisma.videoDaily.findMany({ where: { postId: { in: postIds }, day: { gte: from } } }),
    prisma.vote.findMany({ where: { ...where, voteType: { gt: 0 } }, select: { createdAt: true } }),
    prisma.comment.findMany({ where: { ...where, isDeleted: false }, select: { createdAt: true } }),
  ]);
  for (const row of watched) {
    const day = byDate.get(key(row.day));
    if (day) {
      day.views += row.views;
      day.watchMs += row.watchMs;
    }
  }
  for (const like of likes) {
    const day = byDate.get(key(like.createdAt));
    if (day) day.likes++;
  }
  for (const comment of comments) {
    const day = byDate.get(key(comment.createdAt));
    if (day) day.comments++;
  }
  return days;
}

/**
 * Of those who viewed it, the share (0 to 1) still watching at each tenth of the video, from start to end.
 * Empty when there is nothing to draw from.
 */
export function retention(viewers: { maxPositionMs: number; completed: boolean }[], durationMs: number): number[] {
  if (!viewers.length || durationMs <= 0) return [];
  return Array.from({ length: 11 }, (_, tenth) => {
    // The last moments count as the end, as they do for "watched to the end".
    const at = (Math.min(tenth, 9.5) / 10) * durationMs;
    return viewers.filter((v) => v.completed || v.maxPositionMs >= at).length / viewers.length;
  });
}
