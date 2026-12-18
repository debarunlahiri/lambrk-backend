import { Router, Request, Response } from "express";
import { prisma } from "../../config/prisma";
import { apiError } from "../../utils/apiError";
import {
  authenticate,
  AuthenticatedRequest,
} from "../../middleware/authenticate";

/** Managing the notification list. Listing and marking one as read live in the interactions module. */

const handle =
  (fn: (req: AuthenticatedRequest) => Promise<unknown>) =>
  async (req: Request, res: Response) => {
    try {
      res.json({ success: true, data: await fn(req as AuthenticatedRequest) });
    } catch (e: any) {
      const err = apiError(e);
      res.status(err.status).json({ success: false, error: err.message });
    }
  };

export const notificationRoutes = Router();

notificationRoutes.get(
  "/unread-count",
  authenticate,
  handle(async (req) => {
    // The badge counts what arrived since the notifications screen was last opened; the items stay unread.
    const me = await prisma.user.findUnique({
      where: { id: req.user!.userId },
      select: { notificationsSeenAt: true },
    });
    return {
      count: await prisma.notification.count({
        where: {
          userId: req.user!.userId,
          isRead: false,
          ...(me?.notificationsSeenAt ? { createdAt: { gt: me.notificationsSeenAt } } : {}),
        },
      }),
    };
  }),
);

/** The notifications screen was opened: the badge starts again from zero. Nothing is marked as read. */
notificationRoutes.post(
  "/seen",
  authenticate,
  handle(async (req) => {
    await prisma.user.update({
      where: { id: req.user!.userId },
      data: { notificationsSeenAt: new Date() },
    });
    return { done: true };
  }),
);

notificationRoutes.post(
  "/read-all",
  authenticate,
  handle(async (req) => {
    await prisma.notification.updateMany({
      where: { userId: req.user!.userId, isRead: false },
      data: { isRead: true },
    });
    return { done: true };
  }),
);

notificationRoutes.delete(
  "/:id",
  authenticate,
  handle(async (req) => {
    await prisma.notification.deleteMany({
      where: { id: req.params.id, userId: req.user!.userId },
    });
    return { done: true };
  }),
);

notificationRoutes.delete(
  "/",
  authenticate,
  handle(async (req) => {
    await prisma.notification.deleteMany({
      where: { userId: req.user!.userId },
    });
    return { done: true };
  }),
);

/** The phones to push to. A phone belongs to whichever account registered it last. */
export const deviceRoutes = Router();

const tokenOf = (req: Request) => {
  const token = String(req.body?.token ?? "").trim();
  if (!token || token.length > 4096)
    throw Object.assign(new Error("A device token is required"), {
      status: 400,
    });
  return token;
};

deviceRoutes.post(
  "/",
  authenticate,
  handle(async (req) => {
    const token = tokenOf(req);
    const userId = req.user!.userId;
    await prisma.deviceToken.upsert({
      where: { token },
      create: { token, userId },
      update: { userId },
    });
    return { done: true };
  }),
);

deviceRoutes.delete(
  "/",
  authenticate,
  handle(async (req) => {
    await prisma.deviceToken.deleteMany({
      where: { token: tokenOf(req), userId: req.user!.userId },
    });
    return { done: true };
  }),
);
