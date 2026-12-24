import { prisma } from '../../../config/prisma';

/** What the admin may see of an account. Passwords, tokens and recovery secrets are never read. */
export function findProfile(id: string) {
  return prisma.user.findUnique({
    where: { id },
    select: {
      id: true,
      username: true,
      displayName: true,
      bio: true,
      location: true,
      website: true,
      avatarUrl: true,
      coverUrl: true,
      email: true,
      emailVerifiedAt: true,
      firebaseUid: true,
      karma: true,
      createdAt: true,
      updatedAt: true,
      lastSeenAt: true,
      isBanned: true,
      banReason: true,
      dateOfBirth: true,
      gender: true,
      region: true,
      country: true,
      privateAccount: true,
      chatKey: { select: { device: true, osVersion: true, appVersion: true, backup: true, updatedAt: true } },
    },
  });
}

export function countAll(userId: string) {
  return prisma.$transaction([
    prisma.post.count({ where: { userId, isDeleted: false } }),
    prisma.comment.count({ where: { userId, isDeleted: false } }),
    prisma.follow.count({ where: { followingId: userId } }),
    prisma.follow.count({ where: { followerId: userId } }),
    prisma.story.count({ where: { userId, expiresAt: { gt: new Date() } } }),
    prisma.community.count({ where: { creatorId: userId } }),
    prisma.communityMember.count({ where: { userId } }),
    prisma.message.count({ where: { senderId: userId } }),
    prisma.report.count({ where: { post: { userId } } }),
    prisma.conversationReport.count({ where: { reportedUserId: userId } }),
    prisma.safetyReport.count({ where: { reportedUserId: userId } }),
    prisma.report.count({ where: { reporterId: userId } }),
    prisma.moderationFlag.count({ where: { userId } }),
    prisma.crashReport.count({ where: { userId } }),
    prisma.refreshToken.count({ where: { userId, expiresAt: { gt: new Date() } } }),
    prisma.deviceToken.count({ where: { userId } }),
  ]);
}

export function listPosts(userId: string, take: number, skip: number) {
  return prisma.$transaction([
    prisma.post.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take,
      skip,
      select: {
        id: true,
        title: true,
        caption: true,
        imageUrl: true,
        thumbnailUrl: true,
        mediaType: true,
        upvotes: true,
        downvotes: true,
        commentCount: true,
        viewCount: true,
        createdAt: true,
        isDeleted: true,
        community: { select: { name: true } },
      },
    }),
    prisma.post.count({ where: { userId } }),
  ]);
}

export function listComments(userId: string, take: number, skip: number) {
  return prisma.$transaction([
    prisma.comment.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take,
      skip,
      select: {
        id: true,
        content: true,
        createdAt: true,
        isDeleted: true,
        netScore: true,
        post: { select: { caption: true, user: { select: { username: true } } } },
      },
    }),
    prisma.comment.count({ where: { userId } }),
  ]);
}

/** Every kind of report about this account, newest first. [upTo] of each is enough to cut any page from. */
export function listReportsAbout(userId: string, upTo: number) {
  const newest = { orderBy: { createdAt: 'desc' as const }, take: upTo };
  return prisma.$transaction([
    prisma.report.findMany({ where: { post: { userId } }, ...newest }),
    prisma.conversationReport.findMany({ where: { reportedUserId: userId }, ...newest }),
    prisma.safetyReport.findMany({ where: { reportedUserId: userId }, ...newest }),
    prisma.report.count({ where: { post: { userId } } }),
    prisma.conversationReport.count({ where: { reportedUserId: userId } }),
    prisma.safetyReport.count({ where: { reportedUserId: userId } }),
  ]);
}

export function listFlags(userId: string, take: number, skip: number) {
  return prisma.$transaction([
    prisma.moderationFlag.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take, skip }),
    prisma.moderationFlag.count({ where: { userId } }),
  ]);
}

export function listSecurityEvents(userId: string, take: number, skip: number) {
  return prisma.$transaction([
    prisma.encryptionEvent.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take,
      skip,
      select: { id: true, type: true, device: true, osVersion: true, appVersion: true, ip: true, createdAt: true },
    }),
    prisma.encryptionEvent.count({ where: { userId } }),
  ]);
}

export function listCrashes(userId: string, take: number, skip: number) {
  return prisma.$transaction([
    prisma.crashReport.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take,
      skip,
      select: {
        id: true,
        fatal: true,
        type: true,
        message: true,
        manufacturer: true,
        model: true,
        appVersion: true,
        createdAt: true,
      },
    }),
    prisma.crashReport.count({ where: { userId } }),
  ]);
}

/** Ends every signed-in session and stops pushes until the person signs in again. */
export function endSessions(userId: string) {
  return prisma.$transaction([
    prisma.refreshToken.deleteMany({ where: { userId } }),
    prisma.deviceToken.deleteMany({ where: { userId } }),
  ]);
}

export function removePost(userId: string, id: string) {
  return prisma.post.updateMany({
    where: { id, userId, isDeleted: false },
    data: { isDeleted: true, deletedAt: new Date() },
  });
}

export function removeComment(userId: string, id: string) {
  return prisma.comment.updateMany({
    where: { id, userId, isDeleted: false },
    data: { isDeleted: true, deletedAt: new Date() },
  });
}
