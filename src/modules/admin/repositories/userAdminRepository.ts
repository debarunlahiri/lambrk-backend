import { Prisma } from '@prisma/client';

import { prisma } from '../../../config/prisma';

const fields = {
  id: true,
  username: true,
  displayName: true,
  email: true,
  emailVerifiedAt: true,
  avatarUrl: true,
  karma: true,
  createdAt: true,
  lastSeenAt: true,
  isBanned: true,
  banReason: true,
  _count: { select: { posts: true, comments: true } },
} satisfies Prisma.UserSelect;

/** Sortable columns, by the name the table uses. Only these ever reach ORDER BY. */
export const SORTS = {
  user: Prisma.sql`lower(u.username)`,
  email: Prisma.sql`lower(u.email)`,
  posts: Prisma.sql`posts`,
  comments: Prisma.sql`comments`,
  karma: Prisma.sql`u.karma`,
  joined: Prisma.sql`u.created_at`,
  seen: Prisma.sql`u.last_seen_at`,
  status: Prisma.sql`u.is_banned`,
  gender: Prisma.sql`u.gender`,
};

const POSTS = Prisma.sql`(SELECT count(*) FROM posts p WHERE p.user_id = u.id)::int`;
const COMMENTS = Prisma.sql`(SELECT count(*) FROM comments c WHERE c.user_id = u.id)::int`;
export const COUNTS = { posts: POSTS, comments: COMMENTS, karma: Prisma.sql`u.karma` };
export const DATES = { joined: Prisma.sql`u.created_at`, seen: Prisma.sql`u.last_seen_at` };

/** Raw SQL because Prisma can't filter or page by a count's range. Every value is passed as a parameter. */
export async function listAndCountUsers(
  conditions: Prisma.Sql[],
  sort: keyof typeof SORTS,
  descending: boolean,
  limit: number,
  offset: number,
) {
  const where = conditions.length ? Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}` : Prisma.empty;
  const direction = descending ? Prisma.sql`DESC` : Prisma.sql`ASC`;
  const [users, [{ total }]] = await prisma.$transaction([
    prisma.$queryRaw<any[]>`
      SELECT u.id, u.username, u.display_name AS "displayName", u.email,
        u.email_verified_at IS NOT NULL AS "emailVerified", u.avatar_url AS "avatarUrl", u.karma,
        u.created_at AS "createdAt", u.last_seen_at AS "lastSeenAt", u.is_banned AS "isBanned",
        u.ban_reason AS "banReason", u.gender, ${POSTS} AS posts, ${COMMENTS} AS comments
      FROM users u ${where}
      ORDER BY ${SORTS[sort]} ${direction} NULLS LAST, u.id
      LIMIT ${limit} OFFSET ${offset}`,
    prisma.$queryRaw<{ total: number }[]>`SELECT count(*)::int AS total FROM users u ${where}`,
  ]);
  return { users, total };
}

export function findUserId(id: string) {
  return prisma.user.findUnique({ where: { id }, select: { id: true } });
}

/** Banning also ends every signed-in session and stops pushes to the account's phones. */
export function setBan(id: string, banned: boolean, reason: string | null) {
  return prisma.$transaction([
    prisma.user.update({ where: { id }, data: { isBanned: banned, banReason: reason }, select: fields }),
    ...(banned
      ? [
          prisma.refreshToken.deleteMany({ where: { userId: id } }),
          prisma.deviceToken.deleteMany({ where: { userId: id } }),
        ]
      : []),
  ]);
}
