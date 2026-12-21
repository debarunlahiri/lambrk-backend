import * as shortCodeRepo from '../repositories/shortCodeRepository';
import { randomInt } from 'crypto';

/**
 * A post's short share code, such as "k3Tq-9fZa": lambrk.com/k3Tq-9fZa. The hyphen is what tells it from a
 * username, which can't have one. Random, so codes can't be counted through; who may open the post is still
 * checked when it is opened.
 */
const ALPHABET = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const SHORT_CODE = /^[A-Za-z0-9]{4}-[A-Za-z0-9]{4}$/;

const part = () => Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
export const newShortCode = () => `${part()}-${part()}`;

/** Gives codes to the posts made before there were any. */
export async function backfillShortCodes(): Promise<void> {
  for (;;) {
    const posts = await shortCodeRepo.listPosts();
    if (!posts.length) return;
    for (const { id } of posts) {
      // updateMany leaves updatedAt alone, and does nothing if another run got there first.
      await shortCodeRepo.executeForBackfillShortCodes(newShortCode(), id);
    }
  }
}
