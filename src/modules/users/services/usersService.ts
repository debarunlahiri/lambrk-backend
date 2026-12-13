import fs from "fs";
import path from "path";
import sharp from "sharp";
import { v4 as uuidv4 } from "uuid";
import { saveUpload, UPLOAD_DIR } from "../../../config/storage";
import { prisma } from "../../../config/prisma";
import { notify } from "../../notifications/notify";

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

export class UsersService {
  /** Public profile with counts. postCount matches the profile grid (LoopMix clips are not in it). */
  async getProfile(username: string, viewerId?: string) {
    const user = await prisma.user.findUnique({
      where: { username },
      select: userSelect,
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
    return {
      ...user,
      postCount,
      followerCount,
      followingCount,
      isFollowedByMe: !!mine,
    };
  }

  /** Updates the signed-in user's own profile text. Blank optional fields are cleared. */
  async updateProfile(
    userId: string,
    input: {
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
    return prisma.user.update({
      where: { id: userId },
      data: {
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
      select: { id: true },
    });
    if (!target) throw fail(404, "User not found");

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
      await prisma.follow.upsert({
        where: {
          followerId_followingId: {
            followerId: viewerId,
            followingId: targetId,
          },
        },
        create: { followerId: viewerId, followingId: targetId },
        update: {},
      });
      if (!already)
        notify({
          type: "user_follow",
          actorId: viewerId,
          recipientId: targetId,
        });
    } else {
      await prisma.follow.deleteMany({
        where: { followerId: viewerId, followingId: targetId },
      });
    }
    const followerCount = await prisma.follow.count({
      where: { followingId: targetId },
    });
    return { following: follow, followerCount };
  }

  /** kind "followers": people who follow userId. kind "following": people userId follows. */
  async list(
    kind: "followers" | "following",
    userId: string,
    opts: { cursor?: string; limit: number; viewerId?: string },
  ) {
    const isFollowers = kind === "followers";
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
