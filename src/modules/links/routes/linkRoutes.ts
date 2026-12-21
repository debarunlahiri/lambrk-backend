import { Router } from 'express';
import { optionalAuthenticate } from '../../../middleware/authenticate';
import { recordLinkEvents } from '../controllers/linkController';

/**
 * A record of share links: when one was shared and where to, and when one was opened. The app and website
 * send the link itself; what it points to is worked out here, so a made-up target can't be recorded.
 */
const router = Router();

router.post('/events', optionalAuthenticate, recordLinkEvents);

export default router;
