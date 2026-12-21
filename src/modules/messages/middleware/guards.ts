import * as guardsRepo from '../repositories/guardsRepository';
import rateLimit from 'express-rate-limit';
import { AuthenticatedRequest } from '../../../middleware/authenticate';
import { emitToConversation } from '../../../realtime/socket';

import { RequestHandler } from 'express';

const CHAT_PATH = /^\/([0-9a-f]{8}-[0-9a-f-]{27})(?:\/(\w+))?/i;

const MESSAGE_PATH = /^\/messages\/([^/]+)/;

// Sending and creating are limited per account so nobody can flood an inbox.
export const writeLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  keyGenerator: (req) => (req as AuthenticatedRequest).user!.userId,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: "You're sending messages too fast. Wait a moment.",
  },
});

// Previews make the server fetch a page, so each account only gets so many.
export const previewLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  keyGenerator: (req) => (req as AuthenticatedRequest).user!.userId,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many link previews. Try again shortly.' },
});

/**
 * Tells the other members' apps to look again once any change to a chat has gone through: the app answers
 * with the ordinary GET. Covers sending, editing, deleting, reacting, reading, typing and the group changes.
 */
export const guardChat: RequestHandler = (req, res, next) => {
  if (req.method === 'GET') return next();
  res.on('finish', () => {
    if (res.statusCode >= 300) return;
    const actor = (req as any).user?.userId as string | undefined;
    const chat = CHAT_PATH.exec(req.path);
    if (chat) {
      // Sending goes through post(), which tells everyone itself (forwards land in other chats too).
      if (req.method === 'POST' && ['messages', 'attachments', 'location'].includes(chat[2] ?? '')) return;
      const typingOnly = chat[2] === 'typing';
      emitToConversation(chat[1], { t: typingOnly ? 'typing' : 'chat' }, typingOnly ? actor : undefined).catch(
        () => {},
      );
      return;
    }
    const message = MESSAGE_PATH.exec(req.path);
    // A moving location pushes its own event.
    if (message && !req.path.endsWith('/location')) {
      guardsRepo
        .findMessage(message)
        .then((m) => m && emitToConversation(m.conversationId, { t: 'chat' }))
        .catch(() => {});
    }
  });
  next();
};
