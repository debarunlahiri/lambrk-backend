import { Router } from 'express';
import { getAppVersion } from '../controllers/appController';

const router = Router();

/** Public: an app too old to sign in must still learn that it can update. */
router.get('/version', getAppVersion);

export default router;
