import { Router } from 'express';
import { authenticate } from '../../../middleware/authenticate';
import {
  getMyKeys,
  saveMyKeys,
  getKeyReset,
  sendKeyResetCode,
  verifyKeyReset,
  getConversationKeys,
  saveConversationKeys,
} from '../controllers/e2eeController';

/**
 * Public keys, the person's own PIN-locked copy of their private key, and which chats are encrypted.
 * The server never sees a private key or a PIN, and cannot open the backup.
 */
const router = Router();

router.use(authenticate);

router.get('/keys/me', getMyKeys);

/** How I will confirm replacing my key, and sending the code where that is by email. */
router.get('/keys/me/reset', getKeyReset);
router.post('/keys/me/reset', sendKeyResetCode);
router.post('/keys/me/reset/verify', verifyKeyReset);

/** Sets or replaces my key. A null backup removes the copy kept here. */
router.put('/keys/me', saveMyKeys);

router.get('/conversations/:id', getConversationKeys);

/** Turns encryption on or off for a chat. On needs every member to have a key. */
router.post('/conversations/:id', saveConversationKeys);

export default router;
