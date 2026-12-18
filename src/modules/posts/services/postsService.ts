import { feedFilter, visibleAuthor } from "../../../utils/privacy";
import { screen } from "../../ai/moderation";
import { indexPost } from "../../ai/embeddings";
import { prisma } from "../../../config/prisma";
import { notifyMentions } from "../../notifications/notify";
import sharp from "sharp";
import { v4 as uuidv4 } from "uuid";
import { saveUpload, moveUpload } from "../../../config/storage";
import { forYouPage } from "./loopMixRanking";

interface CreatePostData {
  userId: string;
  /** Photo/GIF, or the cover frame for a video. */
  imageFile?: Express.Multer.File;
  videoFile?: Express.Multer.File;
  /** Files two onwards, in order. A video's cover is the cover file named "<its index>.jpg". */
  extras?: Express.Multer.File[];
  covers?: Express.Multer.File[];
  isLoopMix?: boolean;
  /** Client-reported size of the video (images are measured here). */
  width?: number;
  height?: number;
  durationMs?: number;
  caption?: string | null;
  altText: string;
  communityId: string | null;
}

interface FeedOptions {
  sort: string;
  communityId?: string;
  authorId?: string;
  cursor?: string;
  limit: number;
  userId?: string;
  /** IMAGE (photos + GIFs) | VIDEO */
  mediaType?: string;
  loopMixOnly?: boolean;
}

interface TrendingOptions {
  timeframe: string;
  cursor?: string;
  limit: number;
  userId?: string;
}

const VIDEO_EXTENSIONS: Record<string, string> = {
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
  "video/3gpp": "3gp",
  "video/x-matroska": "mkv",
  "video/x-m4v": "m4v",
};

/** Stores the second and later files of a post. Photos are re-encoded, which also drops their location data. */
async function saveExtras(
  extras: Express.Multer.File[],
  covers: Express.Multer.File[],
) {
  const saved = [];
  for (const [index, file] of extras.entries()) {
    const position = index + 1;
    try {
      if (file.mimetype.startsWith("video/")) {
        const cover = covers.find((c) => c.originalname === `${index}.jpg`);
        const thumbnailUrl = cover
          ? await saveUpload(
              "thumbnails",
              `${uuidv4()}.jpg`,
              await sharp(cover.path).rotate().jpeg({ quality: 80 }).toBuffer(),
            )
          : null;
        const url = await moveUpload(
          "videos",
          `${uuidv4()}.${VIDEO_EXTENSIONS[file.mimetype] || "mp4"}`,
          file.path,
        );
        saved.push({ position, mediaType: "VIDEO", url, thumbnailUrl });
      } else {
        const { width, height } = await sharp(file.path).metadata();
        const gif = file.mimetype === "image/gif";
        const url = gif
          ? await moveUpload("images", `${uuidv4()}.gif`, file.path)
          : await saveUpload(
              "images",
              `${uuidv4()}.jpg`,
              await sharp(file.path).rotate().jpeg({ quality: 88 }).toBuffer(),
            );
        saved.push({
          position,
          mediaType: gif ? "GIF" : "IMAGE",
          url,
          width,
          height,
        });
      }
    } catch {
      throw Object.assign(new Error("Invalid image or video file"), {
        status: 400,
      });
    }
  }
  return saved;
}

export class PostsService {
  async createPost(data: CreatePostData) {
    const { userId, imageFile, videoFile, caption, altText, communityId } =
      data;

    if (communityId) {
      const community = await prisma.community.findUnique({
        where: { id: communityId },
        select: { creatorId: true, isRestricted: true },
      });
      if (community?.isRestricted && community.creatorId !== userId) {
        throw Object.assign(new Error("Only the community admin can post here"), { status: 403 });
      }
    }

    const isVideo = !!videoFile;
    const isGif = !isVideo && imageFile?.mimetype === "image/gif";
    const fileSize = (videoFile ?? imageFile)?.size ?? 0;

    let width: number | undefined = data.width;
    let height: number | undefined = data.height;
    let thumbnailUrl: string | undefined;
    let imageUrl: string | undefined;
    let videoUrl: string | undefined;

    // Photo, GIF or the video's cover frame.
    if (imageFile) {
      try {
        const metadata = await sharp(imageFile.path).metadata();
        if (!isVideo) {
          width = metadata.width;
          height = metadata.height;
        }

        if (!isGif) {
          const thumbnailBuffer = await sharp(imageFile.path)
            .rotate()
            .resize(isVideo ? 360 : 200, isVideo ? 640 : 200, { fit: "cover" })
            .jpeg({ quality: 80 })
            .toBuffer();

          thumbnailUrl = await saveUpload(
            "thumbnails",
            `${uuidv4()}.jpg`,
            thumbnailBuffer,
          );
        }
      } catch (error) {
        const err: any = new Error(
          isVideo ? "Invalid video cover image" : "Invalid image file",
        );
        err.status = 400;
        throw err;
      }

      // GIFs are stored as-is; other formats are normalised to JPEG.
      imageUrl = isGif
        ? await moveUpload("images", `${uuidv4()}.gif`, imageFile.path)
        : await saveUpload(
            "images",
            `${uuidv4()}.jpg`,
            await sharp(imageFile.path)
              .rotate()
              .jpeg({ quality: 88 })
              .toBuffer(),
          );
    }

    if (videoFile) {
      const ext =
        (
          {
            "video/mp4": "mp4",
            "video/quicktime": "mov",
            "video/webm": "webm",
            "video/3gpp": "3gp",
            "video/x-matroska": "mkv",
            "video/x-m4v": "m4v",
          } as Record<string, string>
        )[videoFile.mimetype] || "mp4";
      videoUrl = await moveUpload(
        "videos",
        `${uuidv4()}.${ext}`,
        videoFile.path,
      );
    }

    const extraMedia = await saveExtras(data.extras ?? [], data.covers ?? []);

    const post = await prisma.post.create({
      data: {
        extraMedia: { create: extraMedia },
        imageUrl,
        videoUrl,
        mediaType: isVideo
          ? "VIDEO"
          : isGif
            ? "GIF"
            : imageFile
              ? "IMAGE"
              : "TEXT",
        isLoopMix: isVideo && !!data.isLoopMix,
        durationMs: isVideo ? data.durationMs : undefined,
        thumbnailUrl,
        caption,
        altText,
        isGif,
        fileSize,
        width,
        height,
        userId,
        communityId,
        upvotes: 0,
        downvotes: 0,
        netScore: 0,
        commentCount: 0,
        hotScore: 0,
      },
      include: {
        user: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatarUrl: true,
          },
        },
        extraMedia: { orderBy: { position: "asc" } },
        community: {
          select: {
            id: true,
            name: true,
            displayName: true,
            iconUrl: true,
          },
        },
      },
    });

    notifyMentions(caption, {
      type: "post_mention",
      actorId: userId,
      postId: post.id,
    });
    // After the response: look at it for the moderators' queue, and file it for search by meaning.
    screen({ type: "post", id: post.id, userId, text: [caption, altText].filter(Boolean).join("\n"), imageUrl: post.imageUrl });
    indexPost(post.id).catch(() => {});
    return post;
  }

  async getFeed(options: FeedOptions) {
    const {
      sort,
      communityId,
      authorId,
      cursor,
      limit,
      userId,
      mediaType,
      loopMixOnly,
    } = options;

    if (loopMixOnly && sort === "hot" && !authorId && !communityId) {
      return this.getForYou(cursor, limit, userId);
    }

    const where: any = {
      isDeleted: false,
    };

    if (communityId && communityId !== "global") {
      where.communityId = communityId;
    }
    if (authorId) {
      where.userId = authorId;
    }
    if (mediaType === "VIDEO") {
      where.mediaType = "VIDEO";
    } else if (mediaType === "IMAGE") {
      where.mediaType = { in: ["IMAGE", "GIF"] };
    }
    where.user = visibleAuthor(userId);
    if (!authorId) where.AND = await feedFilter(userId);
    // LoopMix clips live only in the LoopMix tab; every regular feed (home, community, profile) excludes them.
    where.isLoopMix = !!loopMixOnly;

    let orderBy: any = { createdAt: "desc" };

    if (sort === "hot") {
      orderBy = { hotScore: "desc" };
    } else if (sort === "new") {
      orderBy = { createdAt: "desc" };
    } else if (sort === "top") {
      orderBy = { netScore: "desc" };
    }

    const posts = await prisma.post.findMany({
      where,
      orderBy,
      take: limit + 1,
      cursor: cursor ? { id: cursor } : undefined,
      include: {
        user: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatarUrl: true,
          },
        },
        extraMedia: { orderBy: { position: "asc" } },
        community: {
          select: {
            id: true,
            name: true,
            displayName: true,
            iconUrl: true,
          },
        },
        votes: userId
          ? {
              where: { userId },
              select: { voteType: true },
            }
          : false,
      },
    });

    const hasMore = posts.length > limit;
    const postsData = hasMore ? posts.slice(0, -1) : posts;
    const nextCursor = hasMore ? posts[posts.length - 1].id : null;

    const postsWithVotes = postsData.map((post) => ({
      ...post,
      userVote: userId && post.votes.length > 0 ? post.votes[0].voteType : null,
      votes: undefined,
    }));

    return {
      posts: postsWithVotes,
      nextCursor,
      hasMore,
    };
  }

  /** The LoopMix "For you" feed: same shape as getFeed, in a personal, shuffled order. */
  private async getForYou(cursor: string | undefined, limit: number, userId?: string) {
    const { ids, nextCursor, hasMore } = await forYouPage(cursor, limit, userId);

    const posts = await prisma.post.findMany({
      where: { id: { in: ids }, isDeleted: false, user: visibleAuthor(userId), AND: await feedFilter(userId) },
      include: {
        user: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatarUrl: true,
          },
        },
        extraMedia: { orderBy: { position: "asc" } },
        community: {
          select: {
            id: true,
            name: true,
            displayName: true,
            iconUrl: true,
          },
        },
        votes: userId
          ? {
              where: { userId },
              select: { voteType: true },
            }
          : false,
      },
    });

    const byId = new Map(posts.map((post) => [post.id, post]));
    return {
      posts: ids.flatMap((id) => {
        const post = byId.get(id);
        if (!post) return [];
        return [{ ...post, userVote: userId && post.votes.length > 0 ? post.votes[0].voteType : null, votes: undefined }];
      }),
      nextCursor,
      hasMore,
    };
  }

  /** How much of a LoopMix clip someone watched. */
  async recordWatch(postId: string, userId: string, watchedMs: number, durationMs?: number) {
    const post = await prisma.post.findFirst({
      where: { id: postId, isDeleted: false, isLoopMix: true },
      select: { durationMs: true },
    });
    if (!post) return;

    // Photo clips have no length of their own; five seconds is a full look.
    const length = post.durationMs || durationMs || 5000;
    const completion = Math.min(watchedMs / length, 3);
    const key = { userId_postId: { userId, postId } };
    const before = await prisma.reelView.findUnique({ where: key, select: { completion: true } });

    await prisma.reelView.upsert({
      where: key,
      create: { userId, postId, completion, views: 1 },
      update: { completion: Math.max(completion, before?.completion ?? 0), views: { increment: 1 } },
    });
  }

  async markNotInterested(postId: string, userId: string) {
    await prisma.reelView.upsert({
      where: { userId_postId: { userId, postId } },
      create: { userId, postId, notInterested: true },
      update: { notInterested: true },
    });
  }

  async getPostById(postId: string, userId?: string) {
    const post = await prisma.post.findFirst({
      where: {
        id: postId,
        isDeleted: false,
        user: visibleAuthor(userId),
      },
      include: {
        user: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatarUrl: true,
            karma: true,
            createdAt: true,
          },
        },
        extraMedia: { orderBy: { position: "asc" } },
        community: {
          select: {
            id: true,
            name: true,
            displayName: true,
            description: true,
            iconUrl: true,
            creator: {
              select: {
                id: true,
                username: true,
                displayName: true,
                avatarUrl: true,
              },
            },
            _count: { select: { posts: true } },
            createdAt: true,
          },
        },
        votes: userId
          ? {
              where: { userId },
              select: { voteType: true },
            }
          : false,
      },
    });

    if (!post) {
      return null;
    }

    return {
      ...post,
      userVote: userId && post.votes.length > 0 ? post.votes[0].voteType : null,
      votes: undefined,
    };
  }

  async deletePost(postId: string, userId: string) {
    const post = await prisma.post.findUnique({
      where: { id: postId },
      select: { userId: true, isDeleted: true },
    });

    if (!post) {
      throw new Error("Post not found");
    }

    if (post.userId !== userId) {
      throw new Error("You can only delete your own posts");
    }

    if (post.isDeleted) {
      throw new Error("Post already deleted");
    }

    await prisma.post.update({
      where: { id: postId },
      data: {
        isDeleted: true,
        deletedAt: new Date(),
      },
    });
  }

  async getTrendingPosts(options: TrendingOptions) {
    const { timeframe, cursor, limit, userId } = options;

    const now = new Date();
    let timeFilter: Date;

    switch (timeframe) {
      case "hour":
        timeFilter = new Date(now.getTime() - 60 * 60 * 1000);
        break;
      case "day":
        timeFilter = new Date(now.getTime() - 24 * 60 * 60 * 1000);
        break;
      case "week":
        timeFilter = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        break;
      case "month":
        timeFilter = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        break;
      case "all":
        timeFilter = new Date(0);
        break;
      default:
        timeFilter = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    }

    const posts = await prisma.post.findMany({
      where: {
        isDeleted: false,
        isLoopMix: false,
        user: visibleAuthor(userId),
        AND: await feedFilter(userId),
        createdAt: {
          gte: timeFilter,
        },
      },
      orderBy: [
        { netScore: "desc" },
        { commentCount: "desc" },
        { createdAt: "desc" },
      ],
      take: limit + 1,
      cursor: cursor ? { id: cursor } : undefined,
      include: {
        user: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatarUrl: true,
          },
        },
        extraMedia: { orderBy: { position: "asc" } },
        community: {
          select: {
            id: true,
            name: true,
            displayName: true,
            iconUrl: true,
          },
        },
        votes: userId
          ? {
              where: { userId },
              select: { voteType: true },
            }
          : false,
      },
    });

    const hasMore = posts.length > limit;
    const postsData = hasMore ? posts.slice(0, -1) : posts;
    const nextCursor = hasMore ? posts[posts.length - 1].id : null;

    const postsWithVotes = postsData.map((post) => ({
      ...post,
      userVote: userId && post.votes.length > 0 ? post.votes[0].voteType : null,
      votes: undefined,
    }));

    return {
      posts: postsWithVotes,
      nextCursor,
      hasMore,
    };
  }

  async updateHotScores() {
    const posts = await prisma.post.findMany({
      where: { isDeleted: false },
      select: {
        id: true,
        upvotes: true,
        downvotes: true,
        createdAt: true,
      },
    });

    const updates = posts.map((post) => {
      const ageInHours =
        (Date.now() - post.createdAt.getTime()) / (1000 * 60 * 60);
      const hotScore =
        (post.upvotes - post.downvotes) / Math.pow(ageInHours + 2, 1.5);

      return prisma.post.update({
        where: { id: post.id },
        data: { hotScore },
      });
    });

    await Promise.all(updates);
  }
}
