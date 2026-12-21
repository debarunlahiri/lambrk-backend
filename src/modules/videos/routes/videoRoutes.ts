import { Router } from 'express';
import { authenticate, optionalAuthenticate } from '../../../middleware/authenticate';
import {
  getVideoAnalytics,
  getProgress,
  saveProgress,
  getVideoStats,
  getRelatedVideos,
} from '../controllers/videoController';

/** Videos in posts: where each person got to, what creators' videos were watched, and what to watch next. */
const router = Router();

/** Everything I have posted as video, together and one by one. Ahead of "/:id" routes. */
router.get('/analytics', authenticate, getVideoAnalytics);

router.get('/:id/progress', authenticate, getProgress);

router.put('/:id/progress', authenticate, saveProgress);

/** For the person who posted it: how the video is doing. */
router.get('/:id/stats', authenticate, getVideoStats);

/** Videos like the one being watched: same creator, category, tags or community, unwatched ones first. */
router.get('/:id/related', optionalAuthenticate, getRelatedVideos);

export default router;
