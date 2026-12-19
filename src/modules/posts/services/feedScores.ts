/**
 * The numbers behind the "Best" and "Hot" feeds. Votes count, a comment counts for more than a vote, and every
 * five views count as one vote.
 */
export interface Scored {
  netScore: number;
  commentCount: number;
  viewCount?: number;
  createdAt: Date;
}

const weight = (p: Scored) => p.netScore + 2 * p.commentCount + Math.floor((p.viewCount ?? 0) / 5);

/**
 * "Best": newer posts start higher, and every tenfold rise in engagement is worth 12.5 hours of age.
 * It depends only on the post, so it can be stored and sorted by the database.
 */
export function bestScore(p: Scored): number {
  const w = weight(p);
  return Math.sign(w) * Math.log10(Math.max(1, Math.abs(w))) + p.createdAt.getTime() / 1000 / 45_000;
}

/** "Hot": engagement right now, fading fast with age. */
export function hotNow(p: Scored, now = Date.now()): number {
  const hours = Math.max(0, now - p.createdAt.getTime()) / 3_600_000;
  return (weight(p) + 1) / Math.pow(hours + 2, 1.5);
}
