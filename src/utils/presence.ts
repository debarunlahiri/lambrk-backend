import { prisma } from "../config/prisma";

/**
 * Who is around. There is no socket server: an open app polls every few seconds, so each signed-in request
 * counts as a sign of life. Someone is online if theirs was recent.
 */
const ONLINE_MS = 90_000;
/** The column is written at most this often per account. */
const WRITE_MS = 30_000;
const written = new Map<string, number>();

export function seen(userId: string) {
  const now = Date.now();
  if (now - (written.get(userId) ?? 0) < WRITE_MS) return;
  written.set(userId, now);
  // Raw, so that being around doesn't count as a profile edit (updatedAt). Prisma keeps timestamps in UTC.
  prisma.$executeRaw`UPDATE users SET last_seen_at = (NOW() AT TIME ZONE 'UTC') WHERE id = ${userId}`.catch(
    (e) => console.error("Could not record last seen:", e),
  );
}

/** A user row as the app sees it, with whether they are online now. */
export function withPresence<T extends { lastSeenAt: Date | null }>(user: T) {
  return {
    ...user,
    online: !!user.lastSeenAt && Date.now() - user.lastSeenAt.getTime() < ONLINE_MS,
  };
}
