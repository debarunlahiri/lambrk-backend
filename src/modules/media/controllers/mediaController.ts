import { Request, Response } from "express";
import { apiError } from "../../../utils/apiError";
import { MediaService } from "../services/mediaService";
import { AuthenticatedRequest } from "../../../middleware/authenticate";

const mediaService = new MediaService();

export const uploadImage = async (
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

    if (!req.file) {
      res.status(400).json({
        success: false,
        error: "No image file provided",
      });
      return;
    }

    const result = await mediaService.processImageUpload(req.file, userId);

    res.status(200).json({
      success: true,
      message: "Image uploaded successfully",
      data: result,
    });
  } catch (error: any) {
    res.status(apiError(error, 500, "Failed to upload image").status).json({
      success: false,
      error: apiError(error, 500, "Failed to upload image").message,
    });
  }
};
