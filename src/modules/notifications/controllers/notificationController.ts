import * as notificationRepo from '../repositories/notificationRepository';
import { AuthenticatedRequest } from '../../../middleware/authenticate';
import { Request, Response } from 'express';
import { apiError } from '../../../utils/apiError';

/** Managing the notification list. Listing and marking one as read live in the interactions module. */

const handle = (fn: (req: AuthenticatedRequest) => Promise<unknown>) => async (req: Request, res: Response) => {
  try {
    res.json({ success: true, data: await fn(req as AuthenticatedRequest) });
  } catch (e: any) {
    const err = apiError(e);
    res.status(err.status).json({ success: false, error: err.message });
  }
};

const tokenOf = (req: Request) => {
  const token = String(req.body?.token ?? '').trim();
  if (!token || token.length > 4096)
    throw Object.assign(new Error('A device token is required'), {
      status: 400,
    });
  return token;
};

export const getUnreadCount = handle(async (req) => {
  // The badge counts what arrived since the notifications screen was last opened; the items stay unread.
  const me = await notificationRepo.findUser(req.user!.userId);
  return {
    count: await notificationRepo.countNotifications(req.user!.userId, me?.notificationsSeenAt),
  };
});

/** The notifications screen was opened: the badge starts again from zero. Nothing is marked as read. */
export const markSeen = handle(async (req) => {
  await notificationRepo.updateUser(req.user!.userId);
  return { done: true };
});

export const markAllRead = handle(async (req) => {
  await notificationRepo.updateManyNotifications(req.user!.userId);
  return { done: true };
});

export const deleteNotification = handle(async (req) => {
  await notificationRepo.deleteManyNotifications(req.params.id, req.user!.userId);
  return { done: true };
});

export const clearNotifications = handle(async (req) => {
  await notificationRepo.deleteManyNotificationsForClearNotifications(req.user!.userId);
  return { done: true };
});

export const registerDevice = handle(async (req) => {
  const token = tokenOf(req);
  const userId = req.user!.userId;
  await notificationRepo.upsertDeviceToken(token, userId);
  return { done: true };
});

export const unregisterDevice = handle(async (req) => {
  await notificationRepo.deleteManyDeviceTokens(tokenOf(req), req.user!.userId);
  return { done: true };
});
