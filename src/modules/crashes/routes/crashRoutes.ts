import { Router } from 'express';
import { optionalAuthenticate } from '../../../middleware/authenticate';
import { reportCrash } from '../controllers/crashController';

const router = Router();

router.post('/', optionalAuthenticate, reportCrash);

export default router;
