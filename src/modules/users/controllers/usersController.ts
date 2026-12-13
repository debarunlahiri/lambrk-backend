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
