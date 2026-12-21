import { Router } from 'express';
import { summaryLimiter } from '../../ai/routes/summaryRoutes';
import { writeLimiter } from '../middleware/guards';
import { cleanupTemp, upload } from '../middleware/uploads';
import {
  getConversation,
  listMessages,
  updateTyping,
  getReplySuggestions,
  getCatchUp,
  listMedia,
  sendMessage,
  sendAttachment,
  sendLocation,
  markRead,
  muteConversation,
  reportConversation,
  clearConversation,
  leaveGroup,
  setGroupCommunity,
  joinGroup,
  cancelJoinRequest,
} from '../controllers/chatController';

const router = Router();

router.get('/:id', getConversation);

/** Newest first; pass nextCursor back for older messages. */
router.get('/:id/messages', listMessages);

router.post('/:id/typing', updateTyping);

/**
 * Tap-to-send replies for the newest message of a one-to-one chat, written from this chat's last few messages only.
 * Empty unless the newest message is words from the other person; never for groups.
 */
router.get('/:id/suggestions', getReplySuggestions);

/**
 * "What did I miss?": one line about the last [count] messages from other people (the app passes the unread count it
 * had when the chat was opened). Nothing is returned for fewer than 8.
 */
router.get('/:id/catchup', summaryLimiter, getCatchUp);

/** Recent photos, GIFs, videos and documents, for the chat's details. */
router.get('/:id/media', listMedia);

router.post('/:id/messages', writeLimiter, sendMessage);

/** One photo, GIF, video or document per message, in the "file" field, with an optional caption in "content". */
router.post('/:id/attachments', writeLimiter, cleanupTemp, upload, sendAttachment);

/** A place; with liveMinutes it keeps moving with the sender until that time is up. */
router.post('/:id/location', writeLimiter, sendLocation);

router.post('/:id/read', markRead);

router.post('/:id/mute', muteConversation);

/** Flags a group or a one-to-one chat for review. Reporting it again replaces the reason. */
router.post('/:id/report', writeLimiter, reportConversation);

/** Clears the history for me only. */
router.post('/:id/clear', clearConversation);

/** Leaves a group. The last person out removes it, files included. */
router.delete('/:id/members/me', leaveGroup);

/** Lists a group in a community, or takes it off with no communityId. Only group admins can. */
router.put('/:id/community', writeLimiter, setGroupCommunity);

/** Asks to join a group listed in a community the user belongs to. An admin of the group answers. */
router.post('/:id/join', writeLimiter, joinGroup);

/** Takes back the user's own request. */
router.delete('/:id/join', writeLimiter, cancelJoinRequest);

export default router;
