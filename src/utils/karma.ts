import { prisma } from "../config/prisma";

/**
 * Karma is what other people think of what you wrote: their likes minus their dislikes on your posts and
 * comments. Your own votes don't count, and deleted items take their karma with them. It is worked out from
 * the votes themselves, so it can't drift out of step with them.
 */
export async function updateKarma(): Promise<void> {
  await prisma.$executeRaw`
    WITH earned AS (
      SELECT author, SUM(vote_type)::int AS total FROM (
        SELECT p.user_id AS author, v.vote_type FROM votes v
          JOIN posts p ON p.id = v.post_id WHERE p.is_deleted = false AND v.user_id <> p.user_id
        UNION ALL
        SELECT c.user_id, v.vote_type FROM comment_votes v
          JOIN comments c ON c.id = v.comment_id WHERE c.is_deleted = false AND v.user_id <> c.user_id
      ) AS received GROUP BY author
    )
    UPDATE users u SET karma = COALESCE(e.total, 0)
    FROM users base LEFT JOIN earned e ON e.author = base.id
    WHERE u.id = base.id AND u.karma <> COALESCE(e.total, 0)`;
}
