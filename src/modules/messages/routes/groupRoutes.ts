import { Router } from 'express';
import { writeLimiter } from '../middleware/guards';
import { cleanupTemp, iconUpload } from '../middleware/uploads';
import {
  listJoinRequests,
  answerJoinRequest,
  addMembers,
  removeMember,
  voteForCreator,
  renameGroup,
  updateGroupIcon,
  setAdmin,
} from '../controllers/groupController';

const router = Router();

/** Who is waiting to be let in, longest first. */
router.get('/:id/requests', listJoinRequests);

/** Lets someone who asked in, or turns them down. */
router.post('/:id/requests/:userId', writeLimiter, answerJoinRequest);

/** Adds people to a group. Only admins can. */
router.post('/:id/members', writeLimiter, addMembers);

/** Takes someone out of a group. Only admins can, and never the creator: that takes a vote. */
router.delete('/:id/members/:userId', writeLimiter, removeMember);

/** Votes to remove the group's creator, or takes the vote back. Everyone but the creator has one. */
router.post('/:id/creator-vote', writeLimiter, voteForCreator);

/** Renames a group; any member can. An empty name goes back to listing the members. */
router.patch('/:id', writeLimiter, renameGroup);

/** Sets a group's picture from the "image" field; any member can. */
router.put('/:id/icon', writeLimiter, cleanupTemp, iconUpload, updateGroupIcon);

/** Makes a member an admin, or takes that back. Only admins can; the creator stays one unless voted out. */
router.post('/:id/admins', writeLimiter, setAdmin);

export default router;
