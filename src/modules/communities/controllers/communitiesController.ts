import { aiFeatureOn } from "../../ai/replyQuota";
import { Response } from "express";
import { apiError } from "../../../utils/apiError";
import { CommunitiesService } from "../services/communitiesService";
import { AuthenticatedRequest } from "../../../middleware/authenticate";
import { recommendCommunities } from "../../ai/recommendations";

const communitiesService = new CommunitiesService();

export const createCommunity = async (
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

    const { name, displayName, description, isPublic = true, rules, isRestricted, isOver18 } = req.body;
    const iconFile = req.file;

    if (!name || !displayName) {
      res.status(400).json({
        success: false,
        error: "Name and display name are required",
      });
      return;
    }

    if (!/^[a-z0-9_-]+$/.test(name)) {
      res.status(400).json({
        success: false,
        error:
          "Name must contain only lowercase letters, numbers, underscores, and hyphens",
      });
      return;
    }

    const result = await communitiesService.createCommunity({
      creatorId: userId,
      name,
      displayName,
      description: description || null,
      iconFile,
      isPublic,
      rules: typeof rules === "string" ? rules.trim() || null : null,
      isRestricted: isRestricted === true,
      isOver18: isOver18 === true,
    });

    res.status(201).json({
      success: true,
      message: "Community created successfully",
      data: { community: result },
    });
  } catch (error: any) {
    res.status(apiError(error, 500, "Failed to create community").status).json({
      success: false,
      error: apiError(error, 500, "Failed to create community").message,
    });
  }
};

export const updateCommunity = async (
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      res.status(401).json({ success: false, error: "Unauthorized" });
      return;
    }

    // The name is the community's address, so it can't be changed.
    const { displayName, description, isPublic, rules, isRestricted, isOver18 } = req.body;

    if (displayName !== undefined && (typeof displayName !== "string" || !displayName.trim())) {
      res.status(400).json({ success: false, error: "Display name is required" });
      return;
    }

    const community = await communitiesService.updateCommunity(req.params.id, userId, {
      displayName: displayName?.trim(),
      description: typeof description === "string" ? description.trim() || null : undefined,
      isPublic: typeof isPublic === "boolean" ? isPublic : undefined,
      rules: typeof rules === "string" ? rules.trim() || null : undefined,
      isRestricted: typeof isRestricted === "boolean" ? isRestricted : undefined,
      isOver18: typeof isOver18 === "boolean" ? isOver18 : undefined,
    });

    res.status(200).json({ success: true, data: { community } });
  } catch (error: any) {
    const { status, message } = apiError(error, 500, "Failed to update community");
    res.status(status).json({ success: false, error: message });
  }
};

const uploadImage =
  (kind: "icon" | "banner") =>
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const userId = req.user?.userId;
      if (!userId) {
        res.status(401).json({ success: false, error: "Unauthorized" });
        return;
      }

      const community = await communitiesService.setImage(req.params.id, userId, kind, req.file);

      res.status(200).json({ success: true, data: { community } });
    } catch (error: any) {
      const { status, message } = apiError(error, 500, "Failed to upload image");
      res.status(status).json({ success: false, error: message });
    }
  };

export const uploadIcon = uploadImage("icon");
export const uploadBanner = uploadImage("banner");

export const getCommunityByName = async (
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> => {
  try {
    const { name } = req.params;

    const community = await communitiesService.getCommunityByName(
      name,
      req.user?.userId,
    );

    if (!community) {
      res.status(404).json({
        success: false,
        error: "Community not found",
      });
      return;
    }

    res.status(200).json({
      success: true,
      data: { community },
    });
  } catch (error: any) {
    res.status(apiError(error, 500, "Failed to get community").status).json({
      success: false,
      error: apiError(error, 500, "Failed to get community").message,
    });
  }
};

export const listCommunities = async (
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> => {
  try {
    const { search, sort = "popular", cursor, limit = "25" } = req.query;

    const limitNum = Math.min(parseInt(limit as string), 100);

    const result = await communitiesService.listCommunities({
      search: search as string,
      sort: sort as string,
      owned: req.query.owned === "true",
      cursor: cursor as string,
      limit: limitNum,
      viewerId: req.user?.userId,
    });

    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error: any) {
    res.status(apiError(error, 500, "Failed to list communities").status).json({
      success: false,
      error: apiError(error, 500, "Failed to list communities").message,
    });
  }
};

export const banUserFromCommunity = async (
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> => {
  try {
    const { id: communityId } = req.params;
    const userId = req.user?.userId;
    const { userId: targetUserId, reason } = req.body;

    if (!userId) {
      res.status(401).json({
        success: false,
        error: "Unauthorized",
      });
      return;
    }

    if (!targetUserId || !reason) {
      res.status(400).json({
        success: false,
        error: "Target user ID and reason are required",
      });
      return;
    }

    await communitiesService.banUserFromCommunity(
      communityId,
      userId,
      targetUserId,
      reason,
    );

    res.status(200).json({
      success: true,
      message: "User banned from community successfully",
    });
  } catch (error: any) {
    res
      .status(apiError(error, 500, "Failed to ban user from community").status)
      .json({
        success: false,
        error: apiError(error, 500, "Failed to ban user from community")
          .message,
      });
  }
};

export const joinCommunity = async (
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      res.status(401).json({ success: false, error: "Unauthorized" });
      return;
    }

    await communitiesService.joinCommunity(req.params.id, userId);

    res.status(200).json({ success: true });
  } catch (error: any) {
    const { status, message } = apiError(error, 500, "Failed to join community");
    res.status(status).json({ success: false, error: message });
  }
};

export const leaveCommunity = async (
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      res.status(401).json({ success: false, error: "Unauthorized" });
      return;
    }

    await communitiesService.leaveCommunity(req.params.id, userId);

    res.status(200).json({ success: true });
  } catch (error: any) {
    const { status, message } = apiError(error, 500, "Failed to leave community");
    res.status(status).json({ success: false, error: message });
  }
};

/** Communities the signed-in user might like, from what they post, upvote, comment on and have joined. */
export const recommendedCommunities = async (
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> => {
  try {
    const userId = req.user!.userId;
    const limit = Math.min(Math.max(parseInt(String(req.query.limit ?? "10"), 10) || 10, 1), 30);
    // Switched off: nothing is picked, and the app shows the popular communities instead.
    const ids = (await aiFeatureOn(userId, "recommendations")) ? await recommendCommunities(userId, limit) : [];
    res.status(200).json({ success: true, data: { communities: await communitiesService.byIds(ids, userId) } });
  } catch (error: any) {
    const e = apiError(error, 500, "Failed to find communities");
    res.status(e.status).json({ success: false, error: e.message });
  }
};
