import { Router } from 'express';
import rateLimit from 'express-rate-limit';

import { sendAnnouncement } from '../../app/services/announcementService';
import { apiError } from '../../../utils/apiError';
import { openApi } from '../openapi';
import { externalApis } from '../services/apiKeyService';

const router = Router();

// Each send reaches every phone, so the allowance is small.
const announcementLimit = rateLimit({
  windowMs: 60 * 60_000,
  max: Number(process.env.API_ANNOUNCEMENTS_PER_HOUR) || 5,
  keyGenerator: (_req, res) => res.locals.apiKeyId,
  message: { success: false, error: 'This API key has sent too many announcements. Please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// GET /api/external/openapi.json: what an agent or automation tool imports. It holds no secrets.
router.get('/openapi.json', async (req, res) => {
  try {
    res.json(openApi(await externalApis(), `${req.protocol}://${req.get('host')}`));
  } catch (error) {
    const failure = apiError(error, 500, 'Could not describe the API');
    res.status(failure.status).json({ success: false, error: failure.message });
  }
});

// POST /api/external/announcements  { type, title, body, announcementId? }
router.post(
  '/announcements',
  (req, res, next) => {
    // The gate names the key only after allowing it; without one there is nobody to answer for the send.
    if (!res.locals.apiKeyId) return void res.status(401).json({ success: false, error: 'An API key is required' });
    next();
  },
  announcementLimit,
  async (req, res) => {
    try {
      const sent = await sendAnnouncement(req.body);
      console.log(`Announcement ${sent.announcementId} sent with API key "${res.locals.apiKeyName}"`);
      res.json({ success: true, data: sent });
    } catch (error) {
      const failure = apiError(error, 500, 'Could not send the announcement');
      res.status(failure.status).json({ success: false, error: failure.message });
    }
  },
);

export default router;
