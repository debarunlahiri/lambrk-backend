import * as viewRepo from '../repositories/viewRepository';

/*
 * What counts as a view, the same wherever something is watched (video page, mini player, LoopMix):
 * enough of it was watched, it isn't your own, and your last counted view of it is at least half an hour old.
 */

const VIEW_AFTER_MS = 10_000;

export const VIEW_GAP_MS = 30 * 60 * 1000;

/** Ten seconds, or half of anything shorter than twenty. */
export const watchNeeded = (durationMs: number) =>
  durationMs > 0 ? Math.min(VIEW_AFTER_MS, durationMs / 2) : VIEW_AFTER_MS;

export const dayOf = (at: Date) => new Date(at.toISOString().slice(0, 10));

const gapStart = (now: Date) => new Date(now.getTime() - VIEW_GAP_MS);

/** Counts a watched video. Answers with the new total, or null when this watch isn't a new view. */
export async function countVideoView(
  userId: string,
  post: { id: string; userId: string },
  watchedMs: number,
  durationMs: number,
) {
  if (post.userId === userId || watchedMs < watchNeeded(durationMs)) return null;
  const now = new Date();
  if (!(await viewRepo.claimVideoView(userId, post.id, gapStart(now), now))) return null;
  return viewRepo.addVideoView(post.id, dayOf(now));
}

/** Counts a text or photo post that was on screen. */
export function countPostView(userId: string, postId: string, source: string, now = new Date()) {
  return viewRepo.claimPostView(userId, postId, source, gapStart(now), now);
}
