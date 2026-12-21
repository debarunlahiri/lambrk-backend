import { Router } from 'express';
import { writeLimiter } from '../middleware/guards';
import {
  getAttachment,
  deleteMessage,
  editMessage,
  hideMessage,
  reactToMessage,
  forwardMessage,
  getMessage,
  updateLiveLocation,
  stopLiveLocation,
} from '../controllers/messageController';

const router = Router();

/** An attachment, only for members of its conversation. */
router.get('/files/:messageId', getAttachment);

/** Removes my own message, and its file, for everyone. */
router.delete('/messages/:messageId', deleteMessage);

/** Changes the words of my own text message. */
router.patch('/messages/:messageId', writeLimiter, editMessage);

/** Delete for me. */
router.post('/messages/:messageId/hide', hideMessage);

/** Sets my reaction, or removes it when emoji is null. */
router.post('/messages/:messageId/react', writeLimiter, reactToMessage);

/** Copies a message into other conversations I belong to. Each copy gets its own file. */
router.post('/messages/:messageId/forward', writeLimiter, forwardMessage);

/** One message as it stands now: for a live location that has scrolled past the newest page. */
router.get('/messages/:messageId', getMessage);

router.patch('/messages/:messageId/location', updateLiveLocation);

router.post('/messages/:messageId/stop-live', stopLiveLocation);

export default router;
