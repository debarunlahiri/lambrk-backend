import { Router } from 'express';
import { previewLimiter, writeLimiter } from '../middleware/guards';
import {
  getAiUsage,
  setAiReplies,
  setAiFeatures,
  getTyping,
  listConversations,
  getUnreadCount,
  getLinkPreview,
  listCommunityConversations,
  removeCommunityConversation,
  searchPeople,
  openDirectConversation,
  createGroup,
} from '../controllers/inboxController';

const router = Router();

/** This month's AI suggested replies: used so far, the monthly limit, and when it starts over. */
router.get('/ai-usage', getAiUsage);

/** Turns AI suggested replies on or off for the signed-in user. */
router.put('/ai-replies', setAiReplies);

/** Turns one of the other AI features (summaries, catch-up, search, recommendations) on or off. */
router.put('/ai-features', setAiFeatures);

/**
 * Who is typing in each of my chats right now, for the inbox. Answered from memory; the database is only asked
 * when somebody is typing somewhere.
 */
router.get('/typing', getTyping);

/** My conversations, newest activity first. A direct chat appears once something was said in it. */
router.get('/', listConversations);

/** Unread messages across all conversations that aren't muted, for the badge. */
router.get('/unread-count', getUnreadCount);

/** The card for a web link in a message; null when the page offers nothing to show. */
router.get('/link-preview', previewLimiter, getLinkPreview);

/** The groups listed in a community, for the people who have joined it. */
router.get('/community/:communityId', listCommunityConversations);

/** Takes a group off a community's list. Only whoever runs the community; the group itself is untouched. */
router.delete('/community/:communityId/:id', writeLimiter, removeCommunityConversation);

/**
 * Who to message, closest first. Everyone you follow, who follows you or has written to you, ranked by how
 * much the two of you interact: messages count most, then comments, then likes; following adds a base.
 */
router.get('/people', searchPeople);

/** Opens the one-to-one chat with a user, creating it the first time. */
router.post('/direct', writeLimiter, openDirectConversation);

/** Starts a group. Only people you follow, who follow you, or who have written to you can be added. */
router.post('/group', writeLimiter, createGroup);

export default router;
