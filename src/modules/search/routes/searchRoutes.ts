import { Router } from 'express';
import { optionalAuthenticate } from '../../../middleware/authenticate';
import { search } from '../controllers/searchController';

const router = Router();

router.get('/', optionalAuthenticate, search);

export default router;
