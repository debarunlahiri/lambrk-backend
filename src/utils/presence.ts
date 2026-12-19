import { prisma } from "../config/prisma";

/**
 * Who is around. An open phone app holds a WebSocket: it is online for as long as that is open, and offline once
 * it closes. Clients without one (the web) count as online while they made a request recently.
 */
const ONLINE_MS = 90_000;
/** The column is written at most this often per account. */
const WRITE_MS = 30_000;
const written = new Map<string, number>();
/** Accounts with a socket open now. */
const connected = new Set<string>();
/** Accounts whose last socket closed and that haven't been heard from since. */
const departed = new Set<string>();

function record(userId: string) {
  written.set(userId, Date.now());
  // Raw, so that being around doesn't count as a profile edit (updatedAt). Prisma keeps timestamps in UTC.
  prisma.$executeRaw`UPDATE users SET last_seen_at = (NOW() AT TIME ZONE 'UTC') WHERE id = ${userId}`.catch(
    (e) => console.error("Could not record last seen:", e),
  );
}

export function seen(userId: string) {
  departed.delete(userId);
  if (Date.now() - (written.get(userId) ?? 0) >= WRITE_MS) record(userId);
}

/** Their first socket opened. */
export function arrived(userId: string) {
  connected.add(userId);
  seen(userId);
}

/** Their last socket closed: "last seen" is now. */
export function left(userId: string) {
  connected.delete(userId);
  departed.add(userId);
  record(userId);
}

export const isConnected = (userId: string) => connected.has(userId);

/** A user row as the app sees it, with whether they are online now. */
export function withPresence<T extends { id: string; lastSeenAt: Date | null }>(user: T) {
  const recent = !!user.lastSeenAt && Date.now() - user.lastSeenAt.getTime() < ONLINE_MS;
  return { ...user, online: connected.has(user.id) || (recent && !departed.has(user.id)) };
}
