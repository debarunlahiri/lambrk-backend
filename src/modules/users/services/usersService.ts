import fs from "fs";
import { canViewStories } from "../../../utils/storyAccess";
import path from "path";
import sharp from "sharp";
import { v4 as uuidv4 } from "uuid";
import { saveUpload, UPLOAD_DIR } from "../../../config/storage";
import { prisma } from "../../../config/prisma";
import { AuthService } from "../../auth/services/authService";
import { notify } from "../../notifications/notify";
import { canSee, isBlocked, PRIVACY_FIELDS, privacySelect } from "../../../utils/privacy";

const userSelect = {
  id: true,
  username: true,
  displayName: true,
  avatarUrl: true,
  coverUrl: true,
  bio: true,
  location: true,
  website: true,
  karma: true,
  createdAt: true,
} as const;

const fail = (status: number, message: string) =>
  Object.assign(new Error(message), { status });

/** Whether [authorId] has a story [viewerId] may watch, and one they haven't yet. */
async function storyState(authorId: string, viewerId?: string) {
  if (!viewerId || !(await canViewStories(authorId, viewerId))) return { hasStory: false, storyUnseen: false };
  const stories = await prisma.story.findMany({
    where: { userId: authorId, expiresAt: { gt: new Date() } },
    select: { views: { where: { viewerId }, select: { id: true } } },
  });
  return { hasStory: stories.length > 0, storyUnseen: stories.some((s) => !s.views.length) };
}

export class UsersService {
  /** Public profile with counts. postCount matches the profile grid (LoopMix clips are not in it). */
  async getProfile(username: string, viewerId?: string) {
    const user = await prisma.user.findUnique({
      where: { username },
      select: { ...userSelect, ...privacySelect },
    });
    if (!user) throw fail(404, "User not found");

    const [postCount, followerCount, followingCount, mine] = await Promise.all([
      prisma.post.count({ where: { userId: user.id, isLoopMix: false } }),
      prisma.follow.count({ where: { followingId: user.id } }),
      prisma.follow.count({ where: { followerId: user.id } }),
      viewerId && viewerId !== user.id
        ? prisma.follow.findUnique({
            where: {
              followerId_followingId: {
                followerId: viewerId,
                followingId: user.id,
              },
            },
            select: { id: true },
          })
        : null,
    ]);
    const isMe = viewerId === user.id;
    const {
      privateAccount,
      hideFollowerCount,
      hideFollowerList,
      hideFollowingCount,
      hideFollowingList,
      hideFollowButton,
      hideFromMutualList,
      messageButtonEnabled,
      ...shown
    } = user;
    const allowed = isMe || !privateAccount || !!mine;
    const requested =
      !!viewerId &&
      !mine &&
      !!(await prisma.followRequest.findUnique({
        where: { requesterId_targetId: { requesterId: viewerId, targetId: user.id } },
        select: { id: true },
      }));
    return {
      ...shown,
      postCount,
      // Hidden numbers are left out, not sent as zero.
      followerCount: isMe || !hideFollowerCount ? followerCount : null,
      followingCount: isMe || !hideFollowingCount ? followingCount : null,
      isFollowedByMe: !!mine,
      // Only when this viewer is allowed to watch them.
      ...(await storyState(user.id, viewerId)),
      followRequested: requested,
      privateAccount,
      // Someone already following can still unfollow.
      canShowFollowButton: !hideFollowButton || !!mine || requested,
      canViewFollowerList: isMe || (allowed && !hideFollowerList),
      canViewFollowingList: isMe || (allowed && !hideFollowingList),
      messageButtonEnabled,
    };
  }

  /** Turns "hide", "mute" or "block" on or off for another account. */
  async restrict(userId: string, targetId: string, kind: string, on: boolean) {
    if (!["hide", "mute", "block", "restrict"].includes(kind)) throw fail(400, "Unknown action");
    if (userId === targetId) throw fail(400, "That's your own account");
    const target = await prisma.user.findUnique({ where: { id: targetId }, select: { id: true } });
    if (!target) throw fail(404, "User not found");
    const key = { userId, targetId, kind };
    if (!on) {
      await prisma.userRestriction.deleteMany({ where: key });
      return;
    }
    await prisma.userRestriction.upsert({
      where: { userId_targetId_kind: key },
      create: key,
      update: {},
    });
    if (kind === "block") {
      // Blocking also ends following, in both directions.
      const either = [
        { followerId: userId, followingId: targetId },
        { followerId: targetId, followingId: userId },
      ];
      await prisma.follow.deleteMany({ where: { OR: either } });
      await prisma.followRequest.deleteMany({
        where: {
          OR: [
            { requesterId: userId, targetId },
            { requesterId: targetId, targetId: userId },
          ],
        },
      });
    }
  }

  async restrictions(userId: string) {
    const rows = await prisma.userRestriction.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 200,
      select: { kind: true, target: { select: userSelect } },
    });
    return rows.map((r) => ({ kind: r.kind, user: r.target }));
  }

  async privacy(userId: string) {
    return prisma.user.findUniqueOrThrow({ where: { id: userId }, select: privacySelect });
  }

  async updatePrivacy(userId: string, input: Record<string, unknown>) {
    const data: Record<string, boolean> = {};
    for (const field of PRIVACY_FIELDS)
      if (typeof input[field] === "boolean") data[field] = input[field] as boolean;
    if (!Object.keys(data).length) throw fail(400, "Nothing to change");
    const settings = await prisma.user.update({
      where: { id: userId },
      data,
      select: privacySelect,
    });
    // Going public lets everyone who was waiting in.
    if (data.privateAccount === false) {
      const waiting = await prisma.followRequest.findMany({
        where: { targetId: userId },
        select: { requesterId: true },
      });
      await prisma.follow.createMany({
        data: waiting.map((w) => ({ followerId: w.requesterId, followingId: userId })),
        skipDuplicates: true,
      });
      await prisma.followRequest.deleteMany({ where: { targetId: userId } });
    }
    return settings;
  }

  async followRequests(userId: string) {
    const rows = await prisma.followRequest.findMany({
      where: { targetId: userId, requester: { isBanned: false } },
      orderBy: { createdAt: "asc" },
      take: 100,
      select: { requester: { select: userSelect } },
    });
    return rows.map((r) => r.requester);
  }

  async answerFollowRequest(userId: string, requesterId: string, approve: boolean) {
    const key = { requesterId, targetId: userId };
    const { count } = await prisma.followRequest.deleteMany({ where: key });
    // Taken back already: nothing to let in.
    if (count && approve) {
      await prisma.follow.createMany({
        data: [{ followerId: requesterId, followingId: userId }],
        skipDuplicates: true,
      });
      notify({ type: "follow_approved", actorId: userId, recipientId: requesterId });
    }
  }

  /** Updates the signed-in user's own profile text. Blank optional fields are cleared. */
  async updateProfile(
    userId: string,
    input: {
      username?: unknown;
      displayName?: unknown;
      bio?: unknown;
      location?: unknown;
      website?: unknown;
    },
  ) {
    const clean = (v: unknown, max: number) =>
      typeof v === "string" ? v.trim().slice(0, max) : "";
    const displayName = clean(input.displayName, 50);
    if (!displayName) throw fail(400, "Display name is required");
    let website = clean(input.website, 100);
    if (website && !/^https?:\/\//i.test(website))
      website = `https://${website}`;
    if (website) {
      try {
        new URL(website);
      } catch {
        throw fail(400, "That website address is not valid");
      }
    }
    // A new username: same rules as at sign-up, unique ignoring case. Sending the current one changes nothing.
    let username: string | undefined;
    const wanted = clean(input.username, 30);
    if (wanted) {
      const me = await prisma.user.findUnique({ where: { id: userId }, select: { username: true } });
      if (!me) throw fail(404, "User not found");
      if (wanted !== me.username) {
        if (!AuthService.USERNAME_RE.test(wanted)) {
          throw fail(400, "Use 3-30 letters, numbers or underscores for your username");
        }
        const sameName = wanted.toLowerCase() === me.username.toLowerCase();
        if (!sameName) {
          const taken = await prisma.user.findFirst({
            where: { id: { not: userId }, username: { equals: wanted, mode: "insensitive" } },
            select: { id: true },
          });
          if (taken || AuthService.RESERVED.has(wanted.toLowerCase())) {
            throw fail(409, "That username is already taken");
          }
        }
        username = wanted;
      }
    }
    return prisma.user.update({
      where: { id: userId },
      data: {
        ...(username ? { username } : {}),
        displayName,
        bio: clean(input.bio, 160) || null,
        location: clean(input.location, 60) || null,
        website: website || null,
      },
      select: userSelect,
    });
  }

  /** Replaces the profile picture or cover photo (resized; the old file is removed). */
  async setImage(
    userId: string,
    kind: "avatar" | "cover",
    file?: Express.Multer.File,
  ) {
    if (!file) throw fail(400, "Choose a JPG, PNG or WebP image");
    const buf = await sharp(file.path)
      .rotate()
      .resize(
        kind === "avatar"
          ? { width: 512, height: 512, fit: "cover" }
          : { width: 1500, height: 600, fit: "cover" },
      )
      .jpeg({ quality: 85 })
      .toBuffer();
    const url = await saveUpload("images", `${kind}-${uuidv4()}.jpg`, buf);
    const field = kind === "avatar" ? "avatarUrl" : "coverUrl";
    const before = await prisma.user.findUnique({
      where: { id: userId },
      select: { avatarUrl: true, coverUrl: true },
    });
    const user = await prisma.user.update({
      where: { id: userId },
      data: { [field]: url },
      select: userSelect,
    });
    const old = before?.[field];
    if (old && old.startsWith("/uploads/"))
      fs.rm(
        path.join(UPLOAD_DIR, old.replace("/uploads/", "")),
        { force: true },
        () => {},
      );
    return user;
  }

  /** Idempotent: following someone you already follow is a no-op. */
  async setFollowing(viewerId: string, targetId: string, follow: boolean) {
    if (viewerId === targetId) throw fail(400, "You can't follow yourself");
    const target = await prisma.user.findUnique({
      where: { id: targetId },
      select: { id: true, privateAccount: true, hideFollowButton: true },
    });
    if (!target) throw fail(404, "User not found");

    let requested = false;
    if (follow && (await isBlocked(viewerId, targetId)))
      throw fail(403, "You can't follow this account");
    if (follow) {
      const already = await prisma.follow.findUnique({
        where: {
          followerId_followingId: {
            followerId: viewerId,
            followingId: targetId,
          },
        },
        select: { id: true },
      });
      if (!already && target.hideFollowButton)
        throw fail(403, "This account doesn't take new followers");
      if (!already && target.privateAccount) {
        const key = { requesterId: viewerId, targetId };
        const asked = await prisma.followRequest.findUnique({
          where: { requesterId_targetId: key },
        });
        if (!asked) {
          await prisma.followRequest.create({ data: key });
          notify({ type: "follow_request", actorId: viewerId, recipientId: targetId });
        }
        requested = true;
      } else await prisma.follow.upsert({
        where: {
          followerId_followingId: {
            followerId: viewerId,
            followingId: targetId,
          },
        },
        create: { followerId: viewerId, followingId: targetId },
        update: {},
      });
      if (!already && !requested)
        notify({
          type: "user_follow",
          actorId: viewerId,
          recipientId: targetId,
        });
    } else {
      await prisma.follow.deleteMany({
        where: { followerId: viewerId, followingId: targetId },
      });
      await prisma.followRequest.deleteMany({
        where: { requesterId: viewerId, targetId },
      });
    }
    const followerCount = await prisma.follow.count({
      where: { followingId: targetId },
    });
    return { following: follow && !requested, requested, followerCount };
  }

  /** kind "followers": people who follow userId. kind "following": people userId follows. */
  async list(
    kind: "followers" | "following",
    userId: string,
    opts: { cursor?: string; limit: number; viewerId?: string },
  ) {
    const isFollowers = kind === "followers";
    if (opts.viewerId !== userId) {
      const owner = await prisma.user.findUnique({
        where: { id: userId },
        select: { hideFollowerList: true, hideFollowingList: true },
      });
      if (!owner) throw fail(404, "User not found");
      const hidden = isFollowers ? owner.hideFollowerList : owner.hideFollowingList;
      if (hidden || !(await canSee(userId, opts.viewerId)))
        throw fail(403, "This list is private");
    }
    const rows = await prisma.follow.findMany({
      where: isFollowers ? { followingId: userId } : { followerId: userId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: opts.limit + 1,
      ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
      include: {
        follower: { select: userSelect },
        following: { select: userSelect },
      },
    });
    const hasMore = rows.length > opts.limit;
    const page = hasMore ? rows.slice(0, opts.limit) : rows;
    const people = page.map((r) => (isFollowers ? r.follower : r.following));

    const followedByViewer = new Set<string>();
    if (opts.viewerId && people.length) {
      const mine = await prisma.follow.findMany({
        where: {
          followerId: opts.viewerId,
          followingId: { in: people.map((p) => p.id) },
        },
        select: { followingId: true },
      });
      mine.forEach((m) => followedByViewer.add(m.followingId));
    }

    return {
      users: people.map((p) => ({
        ...p,
        isFollowedByMe: followedByViewer.has(p.id),
      })),
      nextCursor: hasMore ? page[page.length - 1].id : null,
      hasMore,
    };
  }
}
