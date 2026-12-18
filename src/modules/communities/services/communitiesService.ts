import { aiFeatureOn } from "../../ai/replyQuota";
import { prisma } from "../../../config/prisma";
import { v4 as uuidv4 } from "uuid";
import fs from "fs";
import path from "path";
import sharp from "sharp";
import { saveUpload, UPLOAD_DIR } from "../../../config/storage";
import { embedQuery, indexCommunity, nearest } from "../../ai/embeddings";

interface CreateCommunityData {
  creatorId: string;
  name: string;
  displayName: string;
  description?: string | null;
  iconFile?: Express.Multer.File;
  isPublic: boolean;
  rules?: string | null;
  isRestricted?: boolean;
  isOver18?: boolean;
}

interface ListCommunitiesOptions {
  /** Only the ones the viewer created. */
  owned?: boolean;
  search?: string;
  sort: string;
  cursor?: string;
  limit: number;
  viewerId?: string;
}

/** Member count, plus the viewer's own membership row when signed in. */
const membershipInclude = (viewerId?: string) => ({
  _count: { select: { posts: true, members: true } },
  members: { where: { userId: viewerId ?? "" }, select: { id: true } },
});

/** The creator is the community admin: always joined, and the only one who can edit it. */
const toResponse = <
  T extends { creatorId: string; _count: { posts: number; members: number }; members: unknown[] },
>(
  { _count, members, ...community }: T,
  viewerId?: string,
) => ({
  ...community,
  postCount: _count.posts,
  memberCount: _count.members,
  isUserSubscribed: members.length > 0 || community.creatorId === viewerId,
  isUserModerator: community.creatorId === viewerId,
});

export class CommunitiesService {
  async createCommunity(data: CreateCommunityData) {
    const { creatorId, name, displayName, description, iconFile, isPublic, rules, isRestricted, isOver18 } =
      data;

    const existingCommunity = await prisma.community.findUnique({
      where: { name },
    });

    if (existingCommunity) {
      throw new Error("Community name already taken");
    }

    let iconUrl: string | undefined;
    if (iconFile) {
      iconUrl = `https://cdn.lambrk.com/icons/${uuidv4()}.jpg`;
    }

    const community = await prisma.community.create({
      data: {
        name,
        displayName,
        description,
        iconUrl,
        isPublic,
        rules,
        isRestricted,
        isOver18,
        creatorId,
        members: { create: { userId: creatorId } },
      },
      include: {
        creator: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatarUrl: true,
          },
        },
        ...membershipInclude(creatorId),
      },
    });

    indexCommunity(community.id).catch(() => {});
    return toResponse(community, creatorId);
  }

  async getCommunityByName(name: string, viewerId?: string) {
    const community = await prisma.community.findUnique({
      where: { name },
      include: {
        creator: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatarUrl: true,
          },
        },
        ...membershipInclude(viewerId),
      },
    });

    if (!community) {
      return null;
    }

    return toResponse(community, viewerId);
  }

  async updateCommunity(
    communityId: string,
    userId: string,
    changes: {
      displayName?: string;
      description?: string | null;
      rules?: string | null;
      isPublic?: boolean;
      isRestricted?: boolean;
      isOver18?: boolean;
    },
  ) {
    const existing = await prisma.community.findUnique({
      where: { id: communityId },
      select: { creatorId: true },
    });

    if (!existing) {
      throw Object.assign(new Error("Community not found"), { status: 404 });
    }

    if (existing.creatorId !== userId) {
      throw Object.assign(new Error("Only the community admin can edit it"), { status: 403 });
    }

    const community = await prisma.community.update({
      where: { id: communityId },
      data: changes,
      include: {
        creator: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatarUrl: true,
          },
        },
        ...membershipInclude(userId),
      },
    });

    indexCommunity(community.id).catch(() => {});
    return toResponse(community, userId);
  }

  /** Replaces the community icon or banner (resized; the old file is removed). */
  async setImage(
    communityId: string,
    userId: string,
    kind: "icon" | "banner",
    file?: Express.Multer.File,
  ) {
    if (!file) {
      throw Object.assign(new Error("Choose a JPG, PNG or WebP image"), { status: 400 });
    }

    const before = await prisma.community.findUnique({
      where: { id: communityId },
      select: { creatorId: true, iconUrl: true, bannerUrl: true },
    });

    if (!before) {
      throw Object.assign(new Error("Community not found"), { status: 404 });
    }

    if (before.creatorId !== userId) {
      throw Object.assign(new Error("Only the community admin can edit it"), { status: 403 });
    }

    const buf = await sharp(file.path)
      .rotate()
      .resize(
        kind === "icon"
          ? { width: 512, height: 512, fit: "cover" }
          : { width: 1500, height: 600, fit: "cover" },
      )
      .jpeg({ quality: 85 })
      .toBuffer();
    const url = await saveUpload("images", `community-${kind}-${uuidv4()}.jpg`, buf);
    const field = kind === "icon" ? "iconUrl" : "bannerUrl";

    const community = await prisma.community.update({
      where: { id: communityId },
      data: { [field]: url },
      include: {
        creator: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatarUrl: true,
          },
        },
        ...membershipInclude(userId),
      },
    });

    const old = before[field];
    if (old && old.startsWith("/uploads/")) {
      fs.rm(path.join(UPLOAD_DIR, old.replace("/uploads/", "")), { force: true }, () => {});
    }

    return toResponse(community, userId);
  }

  async listCommunities(options: ListCommunitiesOptions) {
    const { search, sort, cursor, limit, viewerId, owned } = options;

    // Your own are listed whether or not they're public.
    const where: any =
      owned && viewerId ? { creatorId: viewerId } : { isPublic: true };

    if (search) {
      where.OR = [
        { name: { contains: search, mode: "insensitive" } },
        { displayName: { contains: search, mode: "insensitive" } },
        { description: { contains: search, mode: "insensitive" } },
      ];
      // Also those that mean the same ("cricket" finds a community about IPL), when the AI is set up.
      if (!cursor && (await aiFeatureOn(viewerId, "search"))) {
        const q = await embedQuery(search);
        const close = q ? await nearest("community", q, 10, 0.7) : [];
        if (close.length) where.OR.push({ id: { in: close.map((c) => c.id) } });
      }
    }

    let orderBy: any = { createdAt: "desc" };

    if (sort === "popular") {
      orderBy = [{ posts: { _count: "desc" } }, { createdAt: "desc" }];
    } else if (sort === "new") {
      orderBy = { createdAt: "desc" };
    } else if (sort === "name") {
      orderBy = { displayName: "asc" };
    }

    const communities = await prisma.community.findMany({
      where,
      orderBy,
      take: limit + 1,
      cursor: cursor ? { id: cursor } : undefined,
      include: {
        creator: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatarUrl: true,
          },
        },
        ...membershipInclude(viewerId),
      },
    });

    const hasMore = communities.length > limit;
    const communitiesData = hasMore ? communities.slice(0, -1) : communities;
    const nextCursor = hasMore ? communities[communities.length - 1].id : null;

    return {
      communities: communitiesData.map((c) => toResponse(c, viewerId)),
      nextCursor,
      hasMore,
    };
  }

  /** These communities, in the order given, shaped like the list. */
  async byIds(ids: string[], viewerId?: string) {
    if (!ids.length) return [];
    const rows = await prisma.community.findMany({
      where: { id: { in: ids } },
      include: {
        creator: { select: { id: true, username: true, displayName: true, avatarUrl: true } },
        ...membershipInclude(viewerId),
      },
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    return ids.flatMap((id) => (byId.has(id) ? [toResponse(byId.get(id)!, viewerId)] : []));
  }

  async joinCommunity(communityId: string, userId: string) {
    const community = await prisma.community.findUnique({
      where: { id: communityId },
      select: { creatorId: true, isPublic: true },
    });

    if (!community) {
      throw Object.assign(new Error("Community not found"), { status: 404 });
    }

    if (!community.isPublic && community.creatorId !== userId) {
      throw Object.assign(new Error("This community is private"), { status: 403 });
    }

    const ban = await prisma.communityBan.findUnique({
      where: { communityId_userId: { communityId, userId } },
    });

    if (ban) {
      throw Object.assign(new Error("You are banned from this community"), { status: 403 });
    }

    // Joining twice is a no-op.
    await prisma.communityMember.upsert({
      where: { communityId_userId: { communityId, userId } },
      create: { communityId, userId },
      update: {},
    });
  }

  async leaveCommunity(communityId: string, userId: string) {
    const community = await prisma.community.findUnique({
      where: { id: communityId },
      select: { creatorId: true },
    });

    if (community?.creatorId === userId) {
      throw Object.assign(new Error("The community admin can't leave"), { status: 400 });
    }

    await prisma.communityMember.deleteMany({
      where: { communityId, userId },
    });
  }

  async banUserFromCommunity(
    communityId: string,
    moderatorId: string,
    targetUserId: string,
    reason: string,
  ) {
    const community = await prisma.community.findUnique({
      where: { id: communityId },
      select: { creatorId: true },
    });

    if (!community) {
      throw new Error("Community not found");
    }

    if (community.creatorId !== moderatorId) {
      throw new Error("Only community creator can ban users");
    }

    const existingBan = await prisma.communityBan.findUnique({
      where: {
        communityId_userId: {
          communityId,
          userId: targetUserId,
        },
      },
    });

    if (existingBan) {
      throw new Error("User is already banned from this community");
    }

    await prisma.communityBan.create({
      data: {
        communityId,
        userId: targetUserId,
        reason,
      },
    });

    await prisma.communityMember.deleteMany({
      where: { communityId, userId: targetUserId },
    });
  }

  async unbanUserFromCommunity(
    communityId: string,
    moderatorId: string,
    targetUserId: string,
  ) {
    const community = await prisma.community.findUnique({
      where: { id: communityId },
      select: { creatorId: true },
    });

    if (!community) {
      throw new Error("Community not found");
    }

    if (community.creatorId !== moderatorId) {
      throw new Error("Only community creator can unban users");
    }

    const ban = await prisma.communityBan.findUnique({
      where: {
        communityId_userId: {
          communityId,
          userId: targetUserId,
        },
      },
    });

    if (!ban) {
      throw new Error("User is not banned from this community");
    }

    await prisma.communityBan.delete({
      where: { id: ban.id },
    });
  }

  async getCommunityBans(communityId: string, moderatorId: string) {
    const community = await prisma.community.findUnique({
      where: { id: communityId },
      select: { creatorId: true },
    });

    if (!community) {
      throw new Error("Community not found");
    }

    if (community.creatorId !== moderatorId) {
      throw new Error("Only community creator can view bans");
    }

    const bans = await prisma.communityBan.findMany({
      where: { communityId },
      include: {
        user: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatarUrl: true,
            createdAt: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    return bans;
  }
}
