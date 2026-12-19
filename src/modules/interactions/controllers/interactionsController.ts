import { CHILD_SAFETY, fileChildSafetyReport } from "../../safety/report";
import { Request, Response } from "express";
import { apiError } from "../../../utils/apiError";
import { InteractionsService } from "../services/interactionsService";
import { AuthenticatedRequest } from "../../../middleware/authenticate";

const interactionsService = new InteractionsService();

export const voteOnPost = async (
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      res.status(401).json({
        success: false,
        error: "Unauthorized",
      });
      return;
    }

    const { postId, voteType } = req.body;

    if (!postId || !voteType || !["upvote", "downvote"].includes(voteType)) {
      res.status(400).json({
        success: false,
        error: "Post ID and valid vote type (upvote/downvote) are required",
      });
      return;
    }

    const result = await interactionsService.voteOnPost(
      postId,
      userId,
      voteType,
    );

    res.status(200).json({
      success: true,
      message: "Vote recorded successfully",
      data: result,
    });
  } catch (error: any) {
    res.status(apiError(error, 500, "Failed to vote on post").status).json({
      success: false,
      error: apiError(error, 500, "Failed to vote on post").message,
    });
  }
};

export const createComment = async (
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      res.status(401).json({
        success: false,
        error: "Unauthorized",
      });
      return;
    }

    const { postId, content, parentId, imageUrl, altText } = req.body;

    if (!postId || !content) {
      res.status(400).json({
        success: false,
        error: "Post ID and content are required",
      });
      return;
    }

    if (content.length > 1000) {
      res.status(400).json({
        success: false,
        error: "Comment content must be 1000 characters or less",
      });
      return;
    }

    if (imageUrl && !altText) {
      res.status(400).json({
        success: false,
        error: "Alt text is required when including an image",
      });
      return;
    }

    const result = await interactionsService.createComment({
      postId,
      userId,
      content,
      parentId: parentId || null,
      imageUrl: imageUrl || null,
      altText: altText || null,
    });

    res.status(201).json({
      success: true,
      message: "Comment created successfully",
      data: { comment: result },
    });
  } catch (error: any) {
    res.status(apiError(error, 500, "Failed to create comment").status).json({
      success: false,
      error: apiError(error, 500, "Failed to create comment").message,
    });
  }
};

export const getComments = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const { postId } = req.params;
    const { cursor, limit = "25", sort = "new" } = req.query;
    const userId = (req as any).user?.userId;

    const limitNum = Math.min(parseInt(limit as string), 100);

    const result = await interactionsService.getComments({
      postId,
      cursor: cursor as string,
      limit: limitNum,
      sort: sort as string,
      userId,
    });

    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error: any) {
    res.status(apiError(error, 500, "Failed to get comments").status).json({
      success: false,
      error: apiError(error, 500, "Failed to get comments").message,
    });
  }
};

export const voteOnComment = async (
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      res.status(401).json({
        success: false,
        error: "Unauthorized",
      });
      return;
    }

    const { id: commentId } = req.params;
    const { voteType } = req.body;

    if (!voteType || !["upvote", "downvote"].includes(voteType)) {
      res.status(400).json({
        success: false,
        error: "Valid vote type (upvote/downvote) is required",
      });
      return;
    }

    const result = await interactionsService.voteOnComment(
      commentId,
      userId,
      voteType,
    );

    res.status(200).json({
      success: true,
      message: "Vote recorded successfully",
      data: result,
    });
  } catch (error: any) {
    res.status(apiError(error, 500, "Failed to vote on comment").status).json({
      success: false,
      error: apiError(error, 500, "Failed to vote on comment").message,
    });
  }
};

export const savePost = async (
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      res.status(401).json({
        success: false,
        error: "Unauthorized",
      });
      return;
    }

    const { postId } = req.body;

    if (!postId) {
      res.status(400).json({
        success: false,
        error: "Post ID is required",
      });
      return;
    }

    const result = await interactionsService.savePost(postId, userId);

    res.status(200).json({
      success: true,
      message: result.isSaved
        ? "Post saved successfully"
        : "Post unsaved successfully",
      data: { isSaved: result.isSaved },
    });
  } catch (error: any) {
    res.status(apiError(error, 500, "Failed to save/unsave post").status).json({
      success: false,
      error: apiError(error, 500, "Failed to save/unsave post").message,
    });
  }
};

export const getSavedPosts = async (
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      res.status(401).json({
        success: false,
        error: "Unauthorized",
      });
      return;
    }

    const { cursor, limit = "25", sort = "new" } = req.query;

    const limitNum = Math.min(parseInt(limit as string), 100);

    const result = await interactionsService.getSavedPosts({
      userId,
      cursor: cursor as string,
      limit: limitNum,
      sort: sort as string,
    });

    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error: any) {
    res.status(apiError(error, 500, "Failed to get saved posts").status).json({
      success: false,
      error: apiError(error, 500, "Failed to get saved posts").message,
    });
  }
};

export const reportPost = async (
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      res.status(401).json({
        success: false,
        error: "Unauthorized",
      });
      return;
    }

    const { postId, reason } = req.body;

    if (!postId || !reason) {
      res.status(400).json({
        success: false,
        error: "Post ID and reason are required",
      });
      return;
    }

    if (reason.length > 500) {
      res.status(400).json({
        success: false,
        error: "Reason must be 500 characters or less",
      });
      return;
    }

    await interactionsService.reportPost(postId, userId, reason);
    if (CHILD_SAFETY.test(reason)) {
      await fileChildSafetyReport({ reporterId: userId, targetType: "post", targetId: String(postId), details: reason });
    }

    res.status(201).json({
      success: true,
      message: "Post reported successfully",
    });
  } catch (error: any) {
    res.status(apiError(error, 500, "Failed to report post").status).json({
      success: false,
      error: apiError(error, 500, "Failed to report post").message,
    });
  }
};

export const getNotifications = async (
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      res.status(401).json({
        success: false,
        error: "Unauthorized",
      });
      return;
    }

    const { cursor, limit = "25", unreadOnly = "false" } = req.query;

    const limitNum = Math.min(parseInt(limit as string), 100);
    const unreadOnlyBool = unreadOnly === "true";

    const result = await interactionsService.getNotifications({
      userId,
      cursor: cursor as string,
      limit: limitNum,
      unreadOnly: unreadOnlyBool,
    });

    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error: any) {
    res
      .status(apiError(error, 500, "Failed to get notifications").status)
      .json({
        success: false,
        error: apiError(error, 500, "Failed to get notifications").message,
      });
  }
};

export const markNotificationAsRead = async (
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      res.status(401).json({
        success: false,
        error: "Unauthorized",
      });
      return;
    }

    const { id: notificationId } = req.params;

    await interactionsService.markNotificationAsRead(notificationId, userId);

    res.status(200).json({
      success: true,
      message: "Notification marked as read",
    });
  } catch (error: any) {
    res
      .status(
        apiError(error, 500, "Failed to mark notification as read").status,
      )
      .json({
        success: false,
        error: apiError(error, 500, "Failed to mark notification as read")
          .message,
      });
  }
};
