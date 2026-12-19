import { Request, Response } from "express";
import { apiError } from "../../../utils/apiError";
import { PostsService } from "../services/postsService";
import { AuthenticatedRequest } from "../../../middleware/authenticate";

const postsService = new PostsService();

/** A comma-separated field as a list: no #, spaces around, blanks or repeats. */
const toList = (value: unknown, max: number): string[] => [
  ...new Set(
    String(value ?? "")
      .split(",")
      .map((word) => word.trim().replace(/^#+/, "").slice(0, 30))
      .filter(Boolean),
  ),
].slice(0, max);

export const getCategories = async (_req: Request, res: Response): Promise<void> => {
  try {
    res.status(200).json({ success: true, data: { categories: await postsService.getCategories() } });
  } catch (error: any) {
    const failure = apiError(error, 500, "Failed to get categories");
    res.status(failure.status).json({ success: false, error: failure.message });
  }
};

export const createPost = async (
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

    const {
      caption,
      altText,
      communityId,
      isLoopMix,
      width,
      height,
      durationMs,
      title,
      categoryId,
      tags,
    } = req.body;
    const files = (req.files || {}) as {
      [field: string]: Express.Multer.File[];
    };
    const imageFile = files.image?.[0];
    const videoFile = files.video?.[0];

    const hasFile = !!(imageFile || videoFile);
    const words = String(caption ?? "").trim();
    if (!hasFile && !words) {
      res.status(400).json({
        success: false,
        error:
          "Write something or add a photo, GIF or video (allowed videos: MP4, MOV, WebM, 3GP up to 100 MB)",
      });
      return;
    }
    if (String(isLoopMix) === "true" && !videoFile) {
      res.status(400).json({
        success: false,
        error: "A LoopMix needs a video",
      });
      return;
    }

    if (hasFile && !altText) {
      res.status(400).json({
        success: false,
        error: "Alt text is required for accessibility",
      });
      return;
    }

    const toInt = (v: unknown) => {
      const n = parseInt(String(v ?? ""), 10);
      return Number.isFinite(n) && n > 0 ? n : undefined;
    };

    // Extras only follow a first file.
    const extras =
      !hasFile || String(isLoopMix) === "true" ? [] : (files.extras ?? []);

    const result = await postsService.createPost({
      userId,
      imageFile,
      videoFile,
      extras,
      covers: files.covers ?? [],
      isLoopMix: String(isLoopMix) === "true",
      width: toInt(width),
      height: toInt(height),
      durationMs: toInt(durationMs),
      caption: words || null,
      title: String(title ?? "").trim().slice(0, 100) || null,
      categoryId: String(categoryId ?? "") || null,
      tags: toList(tags, 15),
      altText: hasFile ? altText : "",
      // Community is optional: without one the post lives on the author's profile and in the feeds.
      communityId: communityId || null,
    });

    res.status(201).json({
      success: true,
      message: "Post created successfully",
      data: { post: result },
    });
  } catch (error: any) {
    res.status(apiError(error, 500, "Failed to create post").status).json({
      success: false,
      error: apiError(error, 500, "Failed to create post").message,
    });
  }
};

export const getFeed = async (req: Request, res: Response): Promise<void> => {
  try {
    const {
      sort = "hot",
      communityId,
      authorId,
      cursor,
      limit = "25",
      mediaType,
      loopmix,
    } = req.query;
    const userId = (req as any).user?.userId;

    const limitNum = Math.min(parseInt(limit as string), 100);

    const result = await postsService.getFeed({
      sort: sort as string,
      communityId: communityId as string,
      authorId: authorId as string,
      cursor: cursor as string,
      limit: limitNum,
      userId,
      mediaType: mediaType as string | undefined,
      loopMixOnly: loopmix === "true",
    });

    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error: any) {
    res.status(apiError(error, 500, "Failed to get feed").status).json({
      success: false,
      error: apiError(error, 500, "Failed to get feed").message,
    });
  }
};

export const getPostById = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const { id } = req.params;
    const userId = (req as any).user?.userId;

    const post = await postsService.getPostById(id, userId);

    if (!post) {
      res.status(404).json({
        success: false,
        error: "Post not found",
      });
      return;
    }

    res.status(200).json({
      success: true,
      data: { post },
    });
  } catch (error: any) {
    res.status(apiError(error, 500, "Failed to get post").status).json({
      success: false,
      error: apiError(error, 500, "Failed to get post").message,
    });
  }
};

export const deletePost = async (
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> => {
  try {
    const { id } = req.params;
    const userId = req.user?.userId;

    if (!userId) {
      res.status(401).json({
        success: false,
        error: "Unauthorized",
      });
      return;
    }

    await postsService.deletePost(id, userId);

    res.status(200).json({
      success: true,
      message: "Post deleted successfully",
    });
  } catch (error: any) {
    res.status(apiError(error, 500, "Failed to delete post").status).json({
      success: false,
      error: apiError(error, 500, "Failed to delete post").message,
    });
  }
};

export const getTrendingPosts = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const { timeframe = "day", cursor, limit = "25" } = req.query;
    const userId = (req as any).user?.userId;

    const limitNum = Math.min(parseInt(limit as string), 100);

    const result = await postsService.getTrendingPosts({
      timeframe: timeframe as string,
      cursor: cursor as string,
      limit: limitNum,
      userId,
    });

    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error: any) {
    res
      .status(apiError(error, 500, "Failed to get trending posts").status)
      .json({
        success: false,
        error: apiError(error, 500, "Failed to get trending posts").message,
      });
  }
};

export const recordWatch = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const watchedMs = Number(req.body?.watchedMs);
    const durationMs = Number(req.body?.durationMs) || undefined;
    if (!Number.isFinite(watchedMs) || watchedMs < 0 || (durationMs !== undefined && !(durationMs > 0))) {
      res.status(400).json({ success: false, error: "That watch time is not valid" });
      return;
    }
    await postsService.recordWatch(req.params.id, req.user!.userId, watchedMs, durationMs);
    res.status(200).json({ success: true });
  } catch (error: any) {
    const e = apiError(error, 500, "Failed to record the view");
    res.status(e.status).json({ success: false, error: e.message });
  }
};

export const markNotInterested = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    await postsService.markNotInterested(req.params.id, req.user!.userId);
    res.status(200).json({ success: true });
  } catch (error: any) {
    const e = apiError(error, 500, "Failed to save that");
    res.status(e.status).json({ success: false, error: e.message });
  }
};
