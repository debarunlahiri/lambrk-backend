import { visibleAuthor } from '../../../repositories/privacyRepository';
import { prisma } from '../../../config/prisma';

export function findPost(postId: string) {
  return prisma.post.findUnique({
    where: { id: postId },
    select: { id: true, isDeleted: true, userId: true },
  });
}

export function findVote(postId: string, userId: string) {
  return prisma.vote.findUnique({
    where: {
      userId_postId: {
        postId,
        userId,
      },
    },
  });
}

export function deleteVote(existingVoteId: string) {
  return prisma.vote.delete({
    where: { id: existingVoteId },
  });
}

export function updateVote(existingVoteId: string, voteValue: 1 | -1) {
  return prisma.vote.update({
    where: { id: existingVoteId },
    data: { voteType: voteValue },
  });
}

export function createVote(postId: string, userId: string, voteValue: 1 | -1) {
  return prisma.vote.create({
    data: {
      postId,
      userId,
      voteType: voteValue,
    },
  });
}

export function updatePost(postId: string, upvotesChange: number, downvotesChange: number) {
  return prisma.post.update({
    where: { id: postId },
    data: {
      upvotes: { increment: upvotesChange },
      downvotes: { increment: downvotesChange },
      netScore: { increment: upvotesChange - downvotesChange },
    },
    select: {
      id: true,
      upvotes: true,
      downvotes: true,
      netScore: true,
    },
  });
}

export function findComment(parentId: string) {
  return prisma.comment.findUnique({
    where: { id: parentId },
    select: { id: true, postId: true },
  });
}

export function createComment(
  postId: string,
  userId: string,
  content: string,
  parentId: string | null | undefined,
  imageUrl: string | null | undefined,
) {
  return prisma.comment.create({
    data: {
      postId,
      userId,
      content,
      parentId,
      imageUrl,
      upvotes: 0,
      downvotes: 0,
      netScore: 0,
    },
    include: {
      user: {
        select: {
          id: true,
          username: true,
          displayName: true,
          avatarUrl: true,
        },
      },
      parent: {
        select: {
          id: true,
          userId: true,
          content: true,
        },
      },
    },
  });
}

export function updatePostForCreateComment(postId: string) {
  return prisma.post.update({
    where: { id: postId },
    data: { commentCount: { increment: 1 } },
  });
}

export function listComments(
  postId: string,
  userId: string | undefined,
  postUserId: string,
  orderBy: any,
  limit: number,
  cursor: string | undefined,
) {
  return prisma.comment.findMany({
    // Comments from someone the post's owner restricted are seen only by their writer and the owner.
    where: {
      postId,
      user: visibleAuthor(userId),
      ...(userId === postUserId
        ? {}
        : {
            OR: [
              { userId: userId ?? '' },
              { user: { restrictionsOn: { none: { userId: postUserId, kind: 'restrict' } } } },
            ],
          }),
    },
    orderBy,
    take: limit + 1,
    cursor: cursor ? { id: cursor } : undefined,
    include: {
      user: {
        select: {
          id: true,
          username: true,
          displayName: true,
          avatarUrl: true,
        },
      },
      parent: {
        select: {
          id: true,
          userId: true,
          content: true,
        },
      },
      votes: userId
        ? {
            where: { userId },
            select: { voteType: true },
          }
        : false,
    },
  });
}

export function findCommentForVoteOnComment(commentId: string) {
  return prisma.comment.findUnique({
    where: { id: commentId },
    select: { id: true, userId: true, postId: true },
  });
}

export function findCommentVote(commentId: string, userId: string) {
  return prisma.commentVote.findUnique({
    where: {
      userId_commentId: {
        commentId,
        userId,
      },
    },
  });
}

export function deleteCommentVote(existingVoteId: string) {
  return prisma.commentVote.delete({
    where: { id: existingVoteId },
  });
}

export function updateCommentVote(existingVoteId: string, voteValue: 1 | -1) {
  return prisma.commentVote.update({
    where: { id: existingVoteId },
    data: { voteType: voteValue },
  });
}

export function createCommentVote(commentId: string, userId: string, voteValue: 1 | -1) {
  return prisma.commentVote.create({
    data: {
      commentId,
      userId,
      voteType: voteValue,
    },
  });
}

export function updateComment(commentId: string, upvotesChange: number, downvotesChange: number) {
  return prisma.comment.update({
    where: { id: commentId },
    data: {
      upvotes: { increment: upvotesChange },
      downvotes: { increment: downvotesChange },
      netScore: { increment: upvotesChange - downvotesChange },
    },
    select: {
      id: true,
      upvotes: true,
      downvotes: true,
      netScore: true,
    },
  });
}

export function findSavedPost(postId: string, userId: string) {
  return prisma.savedPost.findUnique({
    where: {
      userId_postId: {
        postId,
        userId,
      },
    },
  });
}

export function deleteSavedPost(existingSaveId: string) {
  return prisma.savedPost.delete({
    where: { id: existingSaveId },
  });
}

export function createSavedPost(postId: string, userId: string) {
  return prisma.savedPost.create({
    data: {
      postId,
      userId,
    },
  });
}

export function listSavedPosts(userId: string, orderBy: any, limit: number, cursor: string | undefined) {
  return prisma.savedPost.findMany({
    where: { userId, post: { user: visibleAuthor(userId) } },
    orderBy,
    take: limit + 1,
    cursor: cursor ? { id: cursor } : undefined,
    include: {
      post: {
        include: {
          user: {
            select: {
              id: true,
              username: true,
              displayName: true,
              avatarUrl: true,
            },
          },
          extraMedia: { orderBy: { position: 'asc' } },
          community: {
            select: {
              id: true,
              name: true,
              displayName: true,
              iconUrl: true,
            },
          },
          votes: {
            where: { userId },
            select: { voteType: true },
          },
        },
      },
    },
  });
}

export function findFirstReport(postId: string, userId: string) {
  return prisma.report.findFirst({
    where: { postId, reporterId: userId },
    select: { id: true },
  });
}

export function createReport(postId: string, userId: string, reason: string) {
  return prisma.report.create({
    data: {
      postId,
      reporterId: userId,
      reason,
      status: 'pending',
    },
  });
}

export function listNotifications(where: any, limit: number, cursor: string | undefined) {
  return prisma.notification.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: limit + 1,
    cursor: cursor ? { id: cursor } : undefined,
  });
}

export function listUsers(
  notificationsData: {
    id: string;
    userId: string;
    createdAt: Date;
    postId: string | null;
    conversationId: string | null;
    content: string;
    type: string;
    commentId: string | null;
    actorUsername: string | null;
    messageId: string | null;
    isRead: boolean;
  }[],
  actorOf: (n: { actorUsername: string | null; content: string }) => string,
) {
  return prisma.user.findMany({
    where: { username: { in: [...new Set(notificationsData.map(actorOf))] } },
    select: { username: true, avatarUrl: true },
  });
}

export function findNotification(notificationId: string) {
  return prisma.notification.findUnique({
    where: { id: notificationId },
    select: { id: true, userId: true },
  });
}

export function updateNotification(notificationId: string) {
  return prisma.notification.update({
    where: { id: notificationId },
    data: { isRead: true },
  });
}
