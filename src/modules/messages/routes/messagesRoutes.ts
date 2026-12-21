import { Router } from 'express';
import { authenticate } from '../../../middleware/authenticate';
import { guardChat } from '../middleware/guards';
import inboxRoutes from './inboxRoutes';
import messageRoutes from './messageRoutes';
import chatRoutes from './chatRoutes';
import groupRoutes from './groupRoutes';

/**
 * Direct messages and group chats. There is no socket server: the app polls.
 * Every route needs a signed-in user, and only members can see or change a conversation.
 * Attachments are private: they are stored outside /uploads and served only to members.
 */

const router = Router();
router.use(authenticate);
router.use(guardChat);

// Order matters: fixed paths (/people, /files, /messages) are registered before /:id.
router.use(inboxRoutes);
router.use(messageRoutes);
router.use(chatRoutes);
router.use(groupRoutes);

export default router;
