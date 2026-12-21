import { Router } from 'express';
import {
  voteOnPost,
  createComment,
  getComments,
  voteOnComment,
  savePost,
  getSavedPosts,
  reportPost,
  getNotifications,
  markNotificationAsRead,
} from '../controllers/interactionsController';
import { authenticate } from '../../../middleware/authenticate';

const router = Router();

// Votes
router.post('/votes', authenticate, voteOnPost);

// Comments
router.post('/comments', authenticate, createComment);
router.get('/comments/:postId', getComments);
router.post('/comments/:id/vote', authenticate, voteOnComment);

// Saved Posts
router.post('/saved', authenticate, savePost);
router.get('/saved', authenticate, getSavedPosts);

// Reports
router.post('/reports', authenticate, reportPost);

// Notifications
router.get('/notifications', authenticate, getNotifications);
router.post('/notifications/:id/read', authenticate, markNotificationAsRead);

export default router;
