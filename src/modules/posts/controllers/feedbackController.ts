import * as feedbackRepo from '../repositories/feedbackRepository';
import { Request, Response } from 'express';

import { apiError } from '../../../utils/apiError';
import { AuthenticatedRequest } from '../../../middleware/authenticate';

const KINDS = ['hidden', 'not_interested', 'fewer'];

/** "Hide this post", "Not interested" and "fewer like this": it leaves the feeds either way. */
export const postFeedback = async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthenticatedRequest).user!.userId;
    const kind = String(req.body?.kind ?? '');
    if (!KINDS.includes(kind)) throw Object.assign(new Error('Unknown action'), { status: 400 });
    const post = await feedbackRepo.findPost(req.params.id);
    if (!post) throw Object.assign(new Error('Post not found'), { status: 404 });
    const key = { userId, postId: post.id };
    await feedbackRepo.upsertPostFeedback(key, kind);
    // LoopMix ranking also learns to show less from that creator.
    if (post.isLoopMix && kind !== 'hidden') await feedbackRepo.upsertReelView(key);
    res.json({ success: true, data: { done: true } });
  } catch (e) {
    const err = apiError(e);
    res.status(err.status).json({ success: false, error: err.message });
  }
};
