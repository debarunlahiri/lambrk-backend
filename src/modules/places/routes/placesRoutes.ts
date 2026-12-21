import { Router } from 'express';
import { authenticate } from '../../../middleware/authenticate';
import { placesLimiter } from '../../../middleware/rateLimiter';
import { autocompletePlaces } from '../controllers/placesController';

const router = Router();

router.get('/autocomplete', authenticate, placesLimiter, autocompletePlaces);

export default router;
