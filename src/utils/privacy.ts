import { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma";

/**
 * A private account's activity is for its owner and the followers it has let in. Use [visibleAuthor] as the
 * author condition of anything listed, and [canSee] where one account is already known.
 * Uploaded files have public addresses, so this hides where things are listed, not the files themselves.
 */
export function visibleAuthor(viewerId?: string): Prisma.UserWhereInput {
  // A closed or banned account's posts are not listed to anyone.
  if (!viewerId) return { privateAccount: false, isBanned: false };
  return {
    isBanned: false,
    OR: [
      { privateAccount: false },
      { id: viewerId },
      // "followers" are the Follow rows where this user is the one followed.
      { followers: { some: { followerId: viewerId } } },
    ],
    // A block works both ways: neither sees the other.
    restrictionsOn: { none: { userId: viewerId, kind: "block" } },
    restrictionsMade: { none: { targetId: viewerId, kind: "block" } },
  };
}

/** True when either of the two has blocked the other. */
export async function isBlocked(a: string, b: string): Promise<boolean> {
  return !!(await prisma.userRestriction.findFirst({
    where: {
      kind: "block",
      OR: [
        { userId: a, targetId: b },
        { userId: b, targetId: a },
      ],
    },
    select: { id: true },
  }));
}

/** True when [userId] wants no notifications from [actorId]. */
export async function isSilenced(userId: string, actorId: string): Promise<boolean> {
  return !!(await prisma.userRestriction.findFirst({
    where: {
      OR: [
        { userId, targetId: actorId, kind: { in: ["mute", "block", "restrict"] } },
        { userId: actorId, targetId: userId, kind: "block" },
      ],
    },
    select: { id: true },
  }));
}

/**
 * What to leave out of a feed for [viewerId]: hidden accounts and posts, and posts sharing a hashtag with
 * ones they asked to see fewer of. A profile someone opens on purpose is not a feed.
 */
export async function feedFilter(viewerId?: string): Promise<Prisma.PostWhereInput[]> {
  if (!viewerId) return [];
  const fewer = await prisma.postFeedback.findMany({
    where: { userId: viewerId, kind: "fewer" },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: { post: { select: { caption: true } } },
  });
  const tags = [
    ...new Set(
      fewer.flatMap((f) => f.post.caption?.match(/#[\p{L}0-9_]{2,}/gu) ?? []),
    ),
  ].slice(0, 30);
  return [
    { feedback: { none: { userId: viewerId } } },
    { user: { restrictionsOn: { none: { userId: viewerId, kind: "hide" } } } },
    // Posts with no caption can't share a tag, and must not be dropped by the test.
    ...(tags.length
      ? [
          {
            OR: [
              { caption: null },
              {
                NOT: {
                  OR: tags.map((tag) => ({
                    caption: { contains: tag, mode: "insensitive" as const },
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
  return !!(await prisma.user.findFirst({
    where: { AND: [{ id: authorId }, visibleAuthor(viewerId)] },
    select: { id: true },
  }));
}

export const PRIVACY_FIELDS = [
  "privateAccount",
  "hideFollowerCount",
  "hideFollowerList",
  "hideFollowingCount",
  "hideFollowingList",
  "hideFollowButton",
  "hideFromMutualList",
  "messageButtonEnabled",
] as const;

export const privacySelect = Object.fromEntries(
  PRIVACY_FIELDS.map((f) => [f, true]),
) as Record<(typeof PRIVACY_FIELDS)[number], true>;
