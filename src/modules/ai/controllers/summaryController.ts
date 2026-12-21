import { Request, Response } from 'express';
import { AuthenticatedRequest } from '../../../middleware/authenticate';
import { aiFeatureOn } from '../services/replyQuotaService';
import { apiError } from '../../../utils/apiError';
import { summarizePost } from '../services/summaryService';

export const getPostSummary = async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthenticatedRequest).user!.userId;
    const data = (await aiFeatureOn(userId, 'summaries'))
      ? await summarizePost(req.params.id, userId)
      : { summary: null };
    res.json({ success: true, data });
  } catch (e: any) {
    const err = apiError(e);
    res.status(err.status).json({ success: false, error: err.message });
  }
};
