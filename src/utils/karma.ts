import * as karmaRepo from '../repositories/karmaRepository';

/**
 * Karma is what other people think of what you wrote: their likes minus their dislikes on your posts and
 * comments. Your own votes don't count, and deleted items take their karma with them. It is worked out from
 * the votes themselves, so it can't drift out of step with them.
 */
export async function updateKarma(): Promise<void> {
  await karmaRepo.executeForUpdateKarma();
}
