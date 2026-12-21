import * as storyAccessRepo from '../repositories/storyAccessRepository';

import { canSee } from './privacy';

/**
 * Who may see an account's stories. All of them first need to be able to see the account at all (not blocked,
 * and following it if it is private).
 */
export const STORY_AUDIENCES = ['EVERYONE', 'FOLLOWERS', 'MUTUALS', 'CLOSE_FRIENDS'] as const;

export async function canViewStories(authorId: string, viewerId: string): Promise<boolean> {
  if (authorId === viewerId) return true;
  if (!(await canSee(authorId, viewerId))) return false;
  const author = await storyAccessRepo.findUser(authorId);
  const follows = async (followerId: string, followingId: string) =>
    !!(await storyAccessRepo.findFirstFollow(followerId, followingId));
  switch (author?.storyAudience) {
    case 'FOLLOWERS':
      return follows(viewerId, authorId);
    case 'MUTUALS':
      return (await follows(viewerId, authorId)) && (await follows(authorId, viewerId));
    case 'CLOSE_FRIENDS':
      return !!(await storyAccessRepo.findFirstCloseFriend(authorId, viewerId));
    default:
      return !!author;
  }
}
