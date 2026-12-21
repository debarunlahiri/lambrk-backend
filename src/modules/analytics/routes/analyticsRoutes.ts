import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { AuthenticatedRequest, authenticate } from '../../../middleware/authenticate';
import { recordViews, getAbout, updateAbout, getOverview, getPostAnalytics } from '../controllers/analyticsController';

/** Which posts were seen and, for their creator, totals about who saw them. Never who. */
const router = Router();

const viewLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  keyGenerator: (req) => (req as AuthenticatedRequest).user!.userId,
  standardHeaders: true,
  legacyHeaders: false,
});

/** The app reports, in batches, the posts that were on screen. */
router.post('/views', authenticate, viewLimiter, recordViews);

/** What the signed-in person chose to share for creators' totals. */
router.get('/about', authenticate, getAbout);

router.put('/about', authenticate, updateAbout);

router.get('/', authenticate, getOverview);

router.get('/posts/:id', authenticate, getPostAnalytics);

export default router;
