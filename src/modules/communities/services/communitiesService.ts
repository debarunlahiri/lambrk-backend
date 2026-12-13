import { prisma } from "../../../config/prisma";
import { v4 as uuidv4 } from "uuid";

interface CreateCommunityData {
  creatorId: string;
  name: string;
  displayName: string;
  description?: string | null;
  iconFile?: Express.Multer.File;
  isPublic: boolean;
}

interface ListCommunitiesOptions {
  search?: string;
  sort: string;
  cursor?: string;
  limit: number;
}

export class CommunitiesService {
  async createCommunity(data: CreateCommunityData) {
    const { creatorId, name, displayName, description, iconFile, isPublic } =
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
        creatorId,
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
        _count: {
          select: {
            posts: true,
          },
        },
      },
    });

    return {
      ...community,
      postCount: community._count.posts,
      _count: undefined,
    };
  }

  async getCommunityByName(name: string) {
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
        _count: {
          select: {
            posts: true,
          },
        },
      },
    });

    if (!community) {
      return null;
    }

    return {
      ...community,
      postCount: community._count.posts,
      _count: undefined,
    };
  }

  async listCommunities(options: ListCommunitiesOptions) {
    const { search, sort, cursor, limit } = options;

    const where: any = {
      isPublic: true,
    };

    if (search) {
      where.OR = [
        { name: { contains: search, mode: "insensitive" } },
        { displayName: { contains: search, mode: "insensitive" } },
        { description: { contains: search, mode: "insensitive" } },
      ];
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
        _count: {
          select: {
            posts: true,
          },
        },
      },
    });

    const hasMore = communities.length > limit;
    const communitiesData = hasMore ? communities.slice(0, -1) : communities;
    const nextCursor = hasMore ? communities[communities.length - 1].id : null;

    const communitiesWithCounts = communitiesData.map((community) => ({
      ...community,
      postCount: community._count.posts,
      _count: undefined,
    }));

    return {
      communities: communitiesWithCounts,
      nextCursor,
      hasMore,
    };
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
