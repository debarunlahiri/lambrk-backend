import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { AuthenticatedRequest, authenticate } from '../../../middleware/authenticate';
import { getPostSummary } from '../controllers/summaryController';

/** One-line summaries of long posts and of what was missed in a chat. Asked for by tapping, then remembered. */

/** People ask for these by tapping, so a modest hourly allowance each is plenty. */
export const summaryLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req as AuthenticatedRequest).user?.userId ?? 'anonymous',
  message: { success: false, error: 'You have asked for a lot of summaries. Try again later.' },
  validate: false,
});

const router = Router();

router.get('/posts/:id/summary', authenticate, summaryLimiter, getPostSummary);

export default router;
