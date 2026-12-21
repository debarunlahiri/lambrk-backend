import * as privacyRepo from '../repositories/privacyRepository';
import { Prisma } from '@prisma/client';

/** True when either of the two has blocked the other. */
export async function isBlocked(a: string, b: string): Promise<boolean> {
  return !!(await privacyRepo.findFirstUserRestriction(a, b));
}

/** True when [userId] wants no notifications from [actorId]. */
export async function isSilenced(userId: string, actorId: string): Promise<boolean> {
  return !!(await privacyRepo.findFirstUserRestrictionForIsSilenced(userId, actorId));
}

/**
 * What to leave out of a feed for [viewerId]: hidden accounts and posts, and posts sharing a hashtag with
 * ones they asked to see fewer of. A profile someone opens on purpose is not a feed.
 */
export async function feedFilter(viewerId?: string): Promise<Prisma.PostWhereInput[]> {
  if (!viewerId) return [];
  const fewer = await privacyRepo.listPostFeedbacks(viewerId);
  const tags = [...new Set(fewer.flatMap((f) => f.post.caption?.match(/#[\p{L}0-9_]{2,}/gu) ?? []))].slice(0, 30);
  return [
    { feedback: { none: { userId: viewerId } } },
    { user: { restrictionsOn: { none: { userId: viewerId, kind: 'hide' } } } },
    // Posts with no caption can't share a tag, and must not be dropped by the test.
    ...(tags.length
      ? [
          {
            OR: [
              { caption: null },
              {
                NOT: {
                  OR: tags.map((tag) => ({
                    caption: { contains: tag, mode: 'insensitive' as const },
                  })),
                },
              },
            ],
          },
        ]
      : []),
  ];
}

export async function canSee(authorId: string, viewerId?: string): Promise<boolean> {
  return !!(await privacyRepo.findFirstUser(authorId, viewerId));
}

export const PRIVACY_FIELDS = [
  'privateAccount',
  'hideFollowerCount',
  'hideFollowerList',
  'hideFollowingCount',
  'hideFollowingList',
  'hideFollowButton',
  'hideFromMutualList',
  'messageButtonEnabled',
] as const;

export const privacySelect = Object.fromEntries(PRIVACY_FIELDS.map((f) => [f, true])) as Record<
  (typeof PRIVACY_FIELDS)[number],
  true
>;
