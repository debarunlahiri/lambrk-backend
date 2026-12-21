import { visibleAuthor } from '../../../repositories/privacyRepository';
import { prisma } from '../../../config/prisma';
import { Prisma } from '@prisma/client';

export const person = {
  id: true,
  username: true,
  displayName: true,
  avatarUrl: true,
} as const;

export function listPosts(
  base: {
    AND: Prisma.PostWhereInput[];
    isLoopMix?: boolean | undefined;
    isDeleted: boolean;
    user: { AND: Prisma.UserWhereInput[] };
  },
  match: { contains: string; mode: 'insensitive' },
  postInclude: {
    readonly user: {
      readonly select: {
        readonly id: true;
        readonly username: true;
        readonly displayName: true;
        readonly avatarUrl: true;
      };
    };
    readonly extraMedia: { readonly orderBy: { readonly position: 'asc' } };
    readonly community: {
      readonly select: { readonly id: true; readonly name: true; readonly displayName: true; readonly iconUrl: true };
    };
    readonly votes: false | { where: { userId: string }; select: { voteType: boolean } };
  },
) {
  return prisma.post.findMany({
    where: { ...base, OR: [{ caption: match }, { altText: match }] },
    orderBy: { createdAt: 'desc' },
    take: 30,
    include: postInclude,
  });
}

export function listPostsForSearch(
  base: {
    AND: Prisma.PostWhereInput[];
    isLoopMix?: boolean | undefined;
    isDeleted: boolean;
    user: { AND: Prisma.UserWhereInput[] };
  },
  wanted: { id: string; score: number }[],
  postInclude: {
    readonly user: {
      readonly select: {
        readonly id: true;
        readonly username: true;
        readonly displayName: true;
        readonly avatarUrl: true;
      };
    };
    readonly extraMedia: { readonly orderBy: { readonly position: 'asc' } };
    readonly community: {
      readonly select: { readonly id: true; readonly name: true; readonly displayName: true; readonly iconUrl: true };
    };
    readonly votes: false | { where: { userId: string }; select: { voteType: boolean } };
  },
) {
  return prisma.post.findMany({
    where: { ...base, id: { in: wanted.map((c) => c.id) } },
    include: postInclude,
  });
}

export function listUsers(name: { contains: string; mode: 'insensitive' }) {
  return prisma.user.findMany({
    where: {
      isBanned: false,
      OR: [{ username: name }, { displayName: name }],
    },
    select: { ...person, bio: true },
    orderBy: { karma: 'desc' },
    take: 20,
  });
}

export function listComments(match: { contains: string; mode: 'insensitive' }, viewerId: string | undefined) {
  return prisma.comment.findMany({
    where: {
      isDeleted: false,
      content: match,
      post: { isDeleted: false, user: visibleAuthor(viewerId) },
      user: { AND: [{ isBanned: false }, visibleAuthor(viewerId)] },
    },
    orderBy: { createdAt: 'desc' },
    take: 20,
    include: { user: { select: person } },
  });
}
