import { httpError } from '../../../utils/apiError';
import * as interactionsRepo from '../repositories/interactionsRepository';
import { canSee } from '../../../utils/privacy';
import { screen, screenReportedPost } from '../../ai/services/moderationService';
import { contexts } from '../../notifications/templates/notificationContext';

import { notify, notifyMentions } from '../../notifications/services/notifyService';

interface CreateCommentData {
  postId: string;
  userId: string;
  content: string;
  parentId?: string | null;
  imageUrl?: string | null;
  altText?: string | null;
}

interface GetCommentsOptions {
  postId: string;
  cursor?: string;
  limit: number;
  sort: string;
  userId?: string;
}

interface GetSavedPostsOptions {
  userId: string;
  cursor?: string;
  limit: number;
  sort: string;
}

interface GetNotificationsOptions {
  userId: string;
  cursor?: string;
  limit: number;
  unreadOnly: boolean;
}

export class InteractionsService {
  async voteOnPost(postId: string, userId: string, voteType: 'upvote' | 'downvote') {
    const voteValue = voteType === 'upvote' ? 1 : -1; // DB column is an int
    const post = await interactionsRepo.findPost(postId);

    if (!post || post.isDeleted || !(await canSee(post.userId, userId))) {
      throw httpError(404, 'Post not found');
    }

    const existingVote = await interactionsRepo.findVote(postId, userId);

    let newVoteType: 'upvote' | 'downvote' | null = voteType;
    let upvotesChange = 0;
    let downvotesChange = 0;

    if (existingVote) {
      if (existingVote.voteType === voteValue) {
        // Remove vote
        await interactionsRepo.deleteVote(existingVote.id);
        newVoteType = null;
        if (voteType === 'upvote') upvotesChange = -1;
        else downvotesChange = -1;
      } else {
        // Change vote
        await interactionsRepo.updateVote(existingVote.id, voteValue);
        if (voteType === 'upvote') {
          upvotesChange = 1;
          downvotesChange = -1;
        } else {
          upvotesChange = -1;
          downvotesChange = 1;
        }
      }
    } else {
      // New vote
      await interactionsRepo.createVote(postId, userId, voteValue);
      if (voteType === 'upvote') upvotesChange = 1;
      else downvotesChange = 1;
    }

    // Update post vote counts
    const updatedPost = await interactionsRepo.updatePost(postId, upvotesChange, downvotesChange);

    if (newVoteType === 'upvote')
      notify({
        type: 'post_like',
        actorId: userId,
        recipientId: post.userId,
        postId,
      });

    return {
      post: updatedPost,
      userVote: newVoteType,
    };
  }

  async createComment(data: CreateCommentData) {
    const { postId, userId, content, parentId, imageUrl } = data;

    const post = await interactionsRepo.findPost(postId);

    if (!post || post.isDeleted || !(await canSee(post.userId, userId))) {
      throw httpError(404, 'Post not found');
    }

    if (parentId) {
      const parentComment = await interactionsRepo.findComment(parentId);

      if (!parentComment || parentComment.postId !== postId) {
        throw httpError(400, 'Invalid parent comment');
      }
    }

    const comment = await interactionsRepo.createComment(postId, userId, content, parentId, imageUrl);

    screen({ type: 'comment', id: comment.id, userId, text: content, imageUrl: comment.imageUrl });

    // Update post comment count
    await interactionsRepo.updatePostForCreateComment(postId);

    // The person answered, then the post's author, then anyone else named; nobody is told twice.
    const where = { actorId: userId, postId, commentId: comment.id };
    const told: string[] = [userId];
    if (comment.parent) {
      notify({
        ...where,
        type: 'comment_reply',
        recipientId: comment.parent.userId,
      });
      told.push(comment.parent.userId);
    }
    if (!told.includes(post.userId)) {
      notify({ ...where, type: 'post_comment', recipientId: post.userId });
      told.push(post.userId);
    }
    notifyMentions(content, { ...where, type: 'comment_mention' }, told);

    return comment;
  }

  async getComments(options: GetCommentsOptions) {
    const { postId, cursor, limit, sort, userId } = options;

    const post = await interactionsRepo.findPost(postId);

    if (!post || post.isDeleted || !(await canSee(post.userId, userId))) {
      throw httpError(404, 'Post not found');
    }

    let orderBy: any = { createdAt: 'desc' };
    if (sort === 'hot') {
      orderBy = { netScore: 'desc' };
    } else if (sort === 'top') {
      orderBy = { netScore: 'desc' };
    }

    const comments = await interactionsRepo.listComments(postId, userId, post.userId, orderBy, limit, cursor);

    const hasMore = comments.length > limit;
    const commentsData = hasMore ? comments.slice(0, -1) : comments;
    const nextCursor = hasMore ? comments[comments.length - 1].id : null;

    const commentsWithVotes = commentsData.map((comment) => ({
      ...comment,
      userVote: userId && comment.votes.length > 0 ? comment.votes[0].voteType : null,
      votes: undefined,
    }));

    return {
      comments: commentsWithVotes,
      nextCursor,
      hasMore,
    };
  }

  async voteOnComment(commentId: string, userId: string, voteType: 'upvote' | 'downvote') {
    const voteValue = voteType === 'upvote' ? 1 : -1; // DB column is an int
    const comment = await interactionsRepo.findCommentForVoteOnComment(commentId);

    if (!comment) {
      throw httpError(404, 'Comment not found');
    }

    const existingVote = await interactionsRepo.findCommentVote(commentId, userId);

    let newVoteType: 'upvote' | 'downvote' | null = voteType;
    let upvotesChange = 0;
    let downvotesChange = 0;

    if (existingVote) {
      if (existingVote.voteType === voteValue) {
        // Remove vote
        await interactionsRepo.deleteCommentVote(existingVote.id);
        newVoteType = null;
        if (voteType === 'upvote') upvotesChange = -1;
        else downvotesChange = -1;
      } else {
        // Change vote
        await interactionsRepo.updateCommentVote(existingVote.id, voteValue);
        if (voteType === 'upvote') {
          upvotesChange = 1;
          downvotesChange = -1;
        } else {
          upvotesChange = -1;
          downvotesChange = 1;
        }
      }
    } else {
      // New vote
      await interactionsRepo.createCommentVote(commentId, userId, voteValue);
      if (voteType === 'upvote') upvotesChange = 1;
      else downvotesChange = 1;
    }

    // Update comment vote counts
    const updatedComment = await interactionsRepo.updateComment(commentId, upvotesChange, downvotesChange);

    if (newVoteType === 'upvote')
      notify({
        type: 'comment_like',
        actorId: userId,
        recipientId: comment.userId,
        postId: comment.postId,
        commentId,
      });

    return {
      comment: updatedComment,
      userVote: newVoteType,
    };
  }

  async savePost(postId: string, userId: string) {
    const post = await interactionsRepo.findPost(postId);

    if (!post || post.isDeleted || !(await canSee(post.userId, userId))) {
      throw httpError(404, 'Post not found');
    }

    const existingSave = await interactionsRepo.findSavedPost(postId, userId);

    if (existingSave) {
      await interactionsRepo.deleteSavedPost(existingSave.id);
      return { isSaved: false };
    } else {
      await interactionsRepo.createSavedPost(postId, userId);
      return { isSaved: true };
    }
  }

  async getSavedPosts(options: GetSavedPostsOptions) {
    const { userId, cursor, limit, sort } = options;

    let orderBy: any = { createdAt: 'desc' };
    if (sort === 'hot') {
      orderBy = { post: { netScore: 'desc' } };
    } else if (sort === 'top') {
      orderBy = { post: { netScore: 'desc' } };
    }

    const savedPosts = await interactionsRepo.listSavedPosts(userId, orderBy, limit, cursor);

    const hasMore = savedPosts.length > limit;
    const savedPostsData = hasMore ? savedPosts.slice(0, -1) : savedPosts;
    const nextCursor = hasMore ? savedPosts[savedPosts.length - 1].id : null;

    const postsWithVotes = savedPostsData.map((saved) => ({
      ...saved.post,
      userVote: saved.post.votes.length > 0 ? saved.post.votes[0].voteType : null,
      votes: undefined,
      savedAt: saved.createdAt,
    }));

    return {
      posts: postsWithVotes,
      nextCursor,
      hasMore,
    };
  }

  async reportPost(postId: string, userId: string, reason: string) {
    const post = await interactionsRepo.findPost(postId);

    if (!post || post.isDeleted || !(await canSee(post.userId, userId))) {
      throw httpError(404, 'Post not found');
    }

    const existingReport = await interactionsRepo.findFirstReport(postId, userId);

    if (existingReport) {
      throw httpError(409, 'You have already reported this post');
    }

    await interactionsRepo.createReport(postId, userId, reason);
    // The moderators' queue gets it with the automatic check's opinion beside the reporter's reason.
    screenReportedPost(postId, reason).catch(() => {});
  }

  async getNotifications(options: GetNotificationsOptions) {
    const { userId, cursor, limit, unreadOnly } = options;

    const where: any = { userId };
    if (unreadOnly) {
      where.isRead = false;
    }

    const notifications = await interactionsRepo.listNotifications(where, limit, cursor);

    const hasMore = notifications.length > limit;
    const notificationsData = hasMore ? notifications.slice(0, -1) : notifications;
    const nextCursor = hasMore ? notifications[notifications.length - 1].id : null;

    // The photo of whoever did it. Rows from before actorUsername existed begin with the name.
    const actorOf = (n: { actorUsername: string | null; content: string }) =>
      n.actorUsername ?? n.content.split(' ')[0];
    const actors = await interactionsRepo.listUsers(notificationsData, actorOf);
    const avatars = new Map(actors.map((a) => [a.username, a.avatarUrl]));
    const about = await contexts(notificationsData, userId);

    return {
      notifications: notificationsData.map((n) => ({
        ...n,
        ...about.get(n.id),
        actorUsername: avatars.has(actorOf(n)) ? actorOf(n) : null,
        actorAvatarUrl: avatars.get(actorOf(n)) ?? null,
      })),
      nextCursor,
      hasMore,
    };
  }

  async markNotificationAsRead(notificationId: string, userId: string) {
    const notification = await interactionsRepo.findNotification(notificationId);

    if (!notification) {
      throw httpError(404, 'Notification not found');
    }

    if (notification.userId !== userId) {
      throw httpError(403, 'Unauthorized');
    }

    await interactionsRepo.updateNotification(notificationId);
  }
}
