import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { optionalAuthenticate } from '../../../middleware/authenticate';
import { evidenceUpload } from '../middleware/evidenceUpload';
import { submitReport } from '../controllers/safetyController';

/** Anyone, signed in or not, can report a child safety concern. */
const router = Router();

router.post(
  '/report',
  rateLimit({ windowMs: 60 * 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false }),
  optionalAuthenticate,
  // JSON reports pass straight through; only a multipart one carries files.
  evidenceUpload,
  submitReport,
);

export default router;
