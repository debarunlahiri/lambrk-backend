import { prisma } from "../config/prisma";
import { canSee } from "./privacy";

/**
 * Who may see an account's stories. All of them first need to be able to see the account at all (not blocked,
 * and following it if it is private).
 */
export const STORY_AUDIENCES = ["EVERYONE", "FOLLOWERS", "MUTUALS", "CLOSE_FRIENDS"] as const;

export async function canViewStories(authorId: string, viewerId: string): Promise<boolean> {
  if (authorId === viewerId) return true;
  if (!(await canSee(authorId, viewerId))) return false;
  const author = await prisma.user.findUnique({ where: { id: authorId }, select: { storyAudience: true } });
  const follows = async (followerId: string, followingId: string) =>
    !!(await prisma.follow.findFirst({ where: { followerId, followingId }, select: { followerId: true } }));
  switch (author?.storyAudience) {
    case "FOLLOWERS":
      return follows(viewerId, authorId);
    case "MUTUALS":
      return (await follows(viewerId, authorId)) && (await follows(authorId, viewerId));
    case "CLOSE_FRIENDS":
      return !!(await prisma.closeFriend.findFirst({ where: { userId: authorId, friendId: viewerId }, select: { userId: true } }));
    default:
      return !!author;
  }
}
