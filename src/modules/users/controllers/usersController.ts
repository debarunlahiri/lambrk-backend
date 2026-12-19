import { prisma } from "../../../config/prisma";
import { screen } from "../../ai/moderation";
import { CHILD_SAFETY, fileChildSafetyReport } from "../../safety/report";
import { Request, Response } from "express";
import { apiError } from "../../../utils/apiError";
import { UsersService } from "../services/usersService";
import { AuthenticatedRequest } from "../../../middleware/authenticate";

const users = new UsersService();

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

const limitOf = (req: Request) =>
  Math.min(
    Math.max(parseInt(String(req.query.limit || "30"), 10) || 30, 1),
    50,
  );
const cursorOf = (req: Request) =>
  req.query.cursor ? String(req.query.cursor) : undefined;

export const getProfile = handle((req) =>
  users
    .getProfile(req.params.username, req.user?.userId)
    .then((user) => ({ user })),
);
export const updateMe = handle((req) =>
  users
    .updateProfile(req.user!.userId, req.body ?? {})
    .then((user) => ({ user })),
);
export const uploadAvatar = handle((req) =>
  users
    .setImage(req.user!.userId, "avatar", req.file)
    .then((user) => ({ user })),
);
export const uploadCover = handle((req) =>
  users
    .setImage(req.user!.userId, "cover", req.file)
    .then((user) => ({ user })),
);
export const follow = handle((req) =>
  users.setFollowing(req.user!.userId, req.params.id, true),
);
export const unfollow = handle((req) =>
  users.setFollowing(req.user!.userId, req.params.id, false),
);
export const getFollowers = handle((req) =>
  users.list("followers", req.params.id, {
    cursor: cursorOf(req),
    limit: limitOf(req),
    viewerId: req.user?.userId,
  }),
);
export const getFollowing = handle((req) =>
  users.list("following", req.params.id, {
    cursor: cursorOf(req),
    limit: limitOf(req),
    viewerId: req.user?.userId,
  }),
);

export const getPrivacy = handle((req) =>
  users.privacy(req.user!.userId).then((privacy) => ({ privacy })),
);
export const updatePrivacy = handle((req) =>
  users
    .updatePrivacy(req.user!.userId, req.body ?? {})
    .then((privacy) => ({ privacy })),
);
export const getFollowRequests = handle((req) =>
  users.followRequests(req.user!.userId).then((list) => ({ users: list })),
);
export const answerFollowRequest = handle(async (req) => {
  if (typeof req.body?.approve !== "boolean")
    throw Object.assign(new Error("Say whether to let them follow"), { status: 400 });
  await users.answerFollowRequest(req.user!.userId, req.params.userId, req.body.approve);
  return { done: true };
});

export const restrict = handle(async (req) => {
  if (typeof req.body?.on !== "boolean")
    throw Object.assign(new Error("Say whether to turn it on"), { status: 400 });
  await users.restrict(req.user!.userId, req.params.id, String(req.body.kind ?? ""), req.body.on);
  return { done: true };
});
/** A report of an account itself, queued for a moderator. */
export const reportUser = handle(async (req) => {
  const reason = String(req.body?.reason ?? "").trim().slice(0, 200);
  if (!reason) throw Object.assign(new Error("Say why you are reporting them"), { status: 400 });
  const target = await prisma.user.findUnique({ where: { id: req.params.id }, select: { id: true, username: true, displayName: true, bio: true } });
  if (!target || target.id === req.user!.userId) throw Object.assign(new Error("User not found"), { status: 404 });
  if (CHILD_SAFETY.test(reason)) {
    await fileChildSafetyReport({ reporterId: req.user!.userId, targetType: "user", targetId: target.id, reportedUserId: target.id, details: reason });
  } else {
    screen({ type: "user", id: target.id, userId: target.id, text: [target.username, target.displayName, target.bio].filter(Boolean).join("\n"), reportReason: reason });
  }
  return { done: true };
});
export const getRestrictions = handle((req) =>
  users.restrictions(req.user!.userId).then((restrictions) => ({ restrictions })),
);
