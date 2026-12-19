import { canSee, visibleAuthor } from "../../../utils/privacy";
import { screen, screenReportedPost } from "../../ai/moderation";
import { contexts } from "../../notifications/context";
import { prisma } from "../../../config/prisma";
import { notify, notifyMentions } from "../../notifications/notify";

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
  async voteOnPost(
    postId: string,
    userId: string,
    voteType: "upvote" | "downvote",
  ) {
    const voteValue = voteType === "upvote" ? 1 : -1; // DB column is an int
    const post = await prisma.post.findUnique({
      where: { id: postId },
      select: { id: true, isDeleted: true, userId: true },
    });

    if (!post || post.isDeleted || !(await canSee(post.userId, userId))) {
      throw new Error("Post not found");
    }

    const existingVote = await prisma.vote.findUnique({
      where: {
        userId_postId: {
          postId,
          userId,
        },
      },
    });

    let newVoteType: "upvote" | "downvote" | null = voteType;
    let upvotesChange = 0;
    let downvotesChange = 0;

    if (existingVote) {
      if (existingVote.voteType === voteValue) {
        // Remove vote
        await prisma.vote.delete({
          where: { id: existingVote.id },
        });
        newVoteType = null;
        if (voteType === "upvote") upvotesChange = -1;
        else downvotesChange = -1;
      } else {
        // Change vote
        await prisma.vote.update({
          where: { id: existingVote.id },
          data: { voteType: voteValue },
        });
        if (voteType === "upvote") {
          upvotesChange = 1;
          downvotesChange = -1;
        } else {
          upvotesChange = -1;
          downvotesChange = 1;
        }
      }
    } else {
      // New vote
      await prisma.vote.create({
        data: {
          postId,
          userId,
          voteType: voteValue,
        },
      });
      if (voteType === "upvote") upvotesChange = 1;
      else downvotesChange = 1;
    }

    // Update post vote counts
    const updatedPost = await prisma.post.update({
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

    if (newVoteType === "upvote")
      notify({
        type: "post_like",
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

    const post = await prisma.post.findUnique({
      where: { id: postId },
      select: { id: true, isDeleted: true, userId: true },
    });

    if (!post || post.isDeleted || !(await canSee(post.userId, userId))) {
      throw new Error("Post not found");
    }

    if (parentId) {
      const parentComment = await prisma.comment.findUnique({
        where: { id: parentId },
        select: { id: true, postId: true },
      });

      if (!parentComment || parentComment.postId !== postId) {
        throw new Error("Invalid parent comment");
      }
    }

    const comment = await prisma.comment.create({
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

    screen({ type: "comment", id: comment.id, userId, text: content, imageUrl: comment.imageUrl });

    // Update post comment count
    await prisma.post.update({
      where: { id: postId },
      data: { commentCount: { increment: 1 } },
    });

    // The person answered, then the post's author, then anyone else named; nobody is told twice.
    const where = { actorId: userId, postId, commentId: comment.id };
    const told: string[] = [userId];
    if (comment.parent) {
      notify({
        ...where,
        type: "comment_reply",
        recipientId: comment.parent.userId,
      });
      told.push(comment.parent.userId);
    }
    if (!told.includes(post.userId)) {
      notify({ ...where, type: "post_comment", recipientId: post.userId });
      told.push(post.userId);
    }
    notifyMentions(content, { ...where, type: "comment_mention" }, told);

    return comment;
  }

  async getComments(options: GetCommentsOptions) {
    const { postId, cursor, limit, sort, userId } = options;

    const post = await prisma.post.findUnique({
      where: { id: postId },
      select: { id: true, isDeleted: true, userId: true },
    });

    if (!post || post.isDeleted || !(await canSee(post.userId, userId))) {
      throw new Error("Post not found");
    }

    let orderBy: any = { createdAt: "desc" };
    if (sort === "hot") {
      orderBy = { netScore: "desc" };
    } else if (sort === "top") {
      orderBy = { netScore: "desc" };
    }

    const comments = await prisma.comment.findMany({
      // Comments from someone the post's owner restricted are seen only by their writer and the owner.
      where: {
        postId,
        user: visibleAuthor(userId),
        ...(userId === post.userId
          ? {}
          : { OR: [{ userId: userId ?? "" }, { user: { restrictionsOn: { none: { userId: post.userId, kind: "restrict" } } } }] }),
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

    const hasMore = comments.length > limit;
    const commentsData = hasMore ? comments.slice(0, -1) : comments;
    const nextCursor = hasMore ? comments[comments.length - 1].id : null;

    const commentsWithVotes = commentsData.map((comment) => ({
      ...comment,
      userVote:
        userId && comment.votes.length > 0 ? comment.votes[0].voteType : null,
      votes: undefined,
    }));

    return {
      comments: commentsWithVotes,
      nextCursor,
      hasMore,
    };
  }

  async voteOnComment(
    commentId: string,
    userId: string,
    voteType: "upvote" | "downvote",
  ) {
    const voteValue = voteType === "upvote" ? 1 : -1; // DB column is an int
    const comment = await prisma.comment.findUnique({
      where: { id: commentId },
      select: { id: true, userId: true, postId: true },
    });

    if (!comment) {
      throw new Error("Comment not found");
    }

    const existingVote = await prisma.commentVote.findUnique({
      where: {
        userId_commentId: {
          commentId,
          userId,
        },
      },
    });

    let newVoteType: "upvote" | "downvote" | null = voteType;
    let upvotesChange = 0;
    let downvotesChange = 0;

    if (existingVote) {
      if (existingVote.voteType === voteValue) {
        // Remove vote
        await prisma.commentVote.delete({
          where: { id: existingVote.id },
        });
        newVoteType = null;
        if (voteType === "upvote") upvotesChange = -1;
        else downvotesChange = -1;
      } else {
        // Change vote
        await prisma.commentVote.update({
          where: { id: existingVote.id },
          data: { voteType: voteValue },
        });
        if (voteType === "upvote") {
          upvotesChange = 1;
          downvotesChange = -1;
        } else {
          upvotesChange = -1;
          downvotesChange = 1;
        }
      }
    } else {
      // New vote
      await prisma.commentVote.create({
        data: {
          commentId,
          userId,
          voteType: voteValue,
        },
      });
      if (voteType === "upvote") upvotesChange = 1;
      else downvotesChange = 1;
    }

    // Update comment vote counts
    const updatedComment = await prisma.comment.update({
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

    if (newVoteType === "upvote")
      notify({
        type: "comment_like",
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
    const post = await prisma.post.findUnique({
      where: { id: postId },
      select: { id: true, isDeleted: true, userId: true },
    });

    if (!post || post.isDeleted || !(await canSee(post.userId, userId))) {
      throw new Error("Post not found");
    }

    const existingSave = await prisma.savedPost.findUnique({
      where: {
        userId_postId: {
          postId,
          userId,
        },
      },
    });

    if (existingSave) {
      await prisma.savedPost.delete({
        where: { id: existingSave.id },
      });
      return { isSaved: false };
    } else {
      await prisma.savedPost.create({
        data: {
          postId,
          userId,
        },
      });
      return { isSaved: true };
    }
  }

  async getSavedPosts(options: GetSavedPostsOptions) {
    const { userId, cursor, limit, sort } = options;

    let orderBy: any = { createdAt: "desc" };
    if (sort === "hot") {
      orderBy = { post: { netScore: "desc" } };
    } else if (sort === "top") {
      orderBy = { post: { netScore: "desc" } };
    }

    const savedPosts = await prisma.savedPost.findMany({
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
            extraMedia: { orderBy: { position: "asc" } },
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

    const hasMore = savedPosts.length > limit;
    const savedPostsData = hasMore ? savedPosts.slice(0, -1) : savedPosts;
    const nextCursor = hasMore ? savedPosts[savedPosts.length - 1].id : null;

    const postsWithVotes = savedPostsData.map((saved) => ({
      ...saved.post,
      userVote:
        saved.post.votes.length > 0 ? saved.post.votes[0].voteType : null,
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
    const post = await prisma.post.findUnique({
      where: { id: postId },
      select: { id: true, isDeleted: true, userId: true },
    });

    if (!post || post.isDeleted || !(await canSee(post.userId, userId))) {
      throw new Error("Post not found");
    }

    const existingReport = await prisma.report.findFirst({
      where: { postId, reporterId: userId },
      select: { id: true },
    });

    if (existingReport) {
      throw new Error("You have already reported this post");
    }

    await prisma.report.create({
      data: {
        postId,
        reporterId: userId,
        reason,
        status: "pending",
      },
    });
    // The moderators' queue gets it with the automatic check's opinion beside the reporter's reason.
    screenReportedPost(postId, reason).catch(() => {});
  }

  async getNotifications(options: GetNotificationsOptions) {
    const { userId, cursor, limit, unreadOnly } = options;

    const where: any = { userId };
    if (unreadOnly) {
      where.isRead = false;
    }

    const notifications = await prisma.notification.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit + 1,
      cursor: cursor ? { id: cursor } : undefined,
    });

    const hasMore = notifications.length > limit;
    const notificationsData = hasMore
      ? notifications.slice(0, -1)
      : notifications;
    const nextCursor = hasMore
      ? notifications[notifications.length - 1].id
      : null;

    // The photo of whoever did it. Rows from before actorUsername existed begin with the name.
    const actorOf = (n: { actorUsername: string | null; content: string }) =>
      n.actorUsername ?? n.content.split(" ")[0];
    const actors = await prisma.user.findMany({
      where: { username: { in: [...new Set(notificationsData.map(actorOf))] } },
      select: { username: true, avatarUrl: true },
    });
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
    const notification = await prisma.notification.findUnique({
      where: { id: notificationId },
      select: { id: true, userId: true },
    });

    if (!notification) {
      throw new Error("Notification not found");
    }

    if (notification.userId !== userId) {
      throw new Error("Unauthorized");
    }

    await prisma.notification.update({
      where: { id: notificationId },
      data: { isRead: true },
    });
  }
}
