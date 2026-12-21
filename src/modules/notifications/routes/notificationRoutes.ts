import { Router } from 'express';
import { authenticate } from '../../../middleware/authenticate';
import {
  getUnreadCount,
  markSeen,
  markAllRead,
  deleteNotification,
  clearNotifications,
  registerDevice,
  unregisterDevice,
} from '../controllers/notificationController';

export const notificationRoutes = Router();

notificationRoutes.get('/unread-count', authenticate, getUnreadCount);

/** The notifications screen was opened: the badge starts again from zero. Nothing is marked as read. */
notificationRoutes.post('/seen', authenticate, markSeen);

notificationRoutes.post('/read-all', authenticate, markAllRead);

notificationRoutes.delete('/:id', authenticate, deleteNotification);

notificationRoutes.delete('/', authenticate, clearNotifications);

/** The phones to push to. A phone belongs to whichever account registered it last. */
export const deviceRoutes = Router();

deviceRoutes.post('/', authenticate, registerDevice);

deviceRoutes.delete('/', authenticate, unregisterDevice);
