import { Router } from 'express';
import { authenticate } from '../../../middleware/authenticate';
import { getAge, saveAge } from '../controllers/ageController';

/** A person's own date of birth. It is never part of a profile and nobody else can read it. */
const router = Router();

router.use(authenticate);

router.get('/', getAge);

router.put('/', saveAge);

export default router;
