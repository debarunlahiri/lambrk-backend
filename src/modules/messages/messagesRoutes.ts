import { Router, Request, Response } from "express";
import rateLimit from "express-rate-limit";
import multer from "multer";
import fs from "fs";
import path from "path";
import sharp from "sharp";
import { v4 as uuidv4 } from "uuid";
import { prisma } from "../../config/prisma";
import {
  TMP_DIR,
  CHAT_UPLOAD_DIR,
  UPLOAD_DIR,
  saveUpload,
} from "../../config/storage";
import { apiError } from "../../utils/apiError";
import {
  authenticate,
  AuthenticatedRequest,
} from "../../middleware/authenticate";
import { notify, push } from "../notifications/notify";
import { withPresence } from "../../utils/presence";

/**
 * Direct messages and group chats. There is no socket server: the app polls.
 * Every route needs a signed-in user, and only members can see or change a conversation.
 * Attachments are private: they are stored outside /uploads and served only to members.
 */

const MAX_MEMBERS = 32;
const MAX_LENGTH = 2000;
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const LIVE_MINUTES = [15, 60, 480];
const REACTIONS = ["❤️", "👍", "😂", "😮", "😢", "🙏"];

/** The only files that can be sent. The stored extension comes from here, never from the uploaded name. */
const FILE_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/heic": "heic",
  "image/heif": "heif",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
  "video/3gpp": "3gp",
  "video/x-matroska": "mkv",
  "video/x-m4v": "m4v",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/aac": "aac",
  "audio/ogg": "ogg",
  "audio/wav": "wav",
  "application/pdf": "pdf",
  "text/plain": "txt",
  "text/csv": "csv",
  "application/rtf": "rtf",
  "application/zip": "zip",
  "application/msword": "doc",
  "application/vnd.ms-excel": "xls",
  "application/vnd.ms-powerpoint": "ppt",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    "docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation":
    "pptx",
  "application/vnd.oasis.opendocument.text": "odt",
};

const person = {
  id: true,
  username: true,
  displayName: true,
  avatarUrl: true,
} as const;
/** For the people you can message; message senders don't carry presence. */
const member = { ...person, lastSeenAt: true } as const;
const fail = (status: number, message: string) =>
  Object.assign(new Error(message), { status });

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

/** Messages the viewer deleted for themselves are never shown to them again. */
const notHidden = (userId: string) => ({ hiddenFor: { none: { userId } } });

const conversationInclude = (viewerId: string) => ({
  members: {
    include: { user: { select: member } },
    orderBy: { joinedAt: "asc" as const },
  },
  messages: {
    where: notHidden(viewerId),
    orderBy: [{ createdAt: "desc" as const }, { id: "desc" as const }],
    take: 1,
  },
});

/** Everything needed to show a message. */
const messageInclude = {
  sender: { select: person },
  replyTo: { include: { sender: { select: person } } },
  reactions: { orderBy: { createdAt: "asc" as const } },
};

/** One line for the inbox. */
function preview(m: any): string {
  if (m.isDeleted) return "Message deleted";
  switch (m.type) {
    case "IMAGE":
      return "Photo";
    case "GIF":
      return "GIF";
    case "VIDEO":
      return "Video";
    case "FILE":
      return m.fileName || "Document";
    case "LOCATION":
      return "Location";
    case "LIVE_LOCATION":
      return "Live location";
    default:
      // Shared posts and profiles are sent as their link.
      if (/https:\/\/lambrk\.com\/post\//.test(m.content))
        return "Shared a post";
      if (/https:\/\/lambrk\.com\/user\//.test(m.content))
        return "Shared a profile";
      return m.content;
  }
}

const isAdmin = (
  conversation: { isGroup: boolean; createdById: string },
  m: { userId: string; isAdmin: boolean },
) => conversation.isGroup && (m.isAdmin || m.userId === conversation.createdById);

/** A member as the app sees them. */
const presentMember = (conversation: any, m: any) => ({
  ...withPresence(m.user),
  isAdmin: isAdmin(conversation, m),
  // For "Seen by" in groups.
  lastReadAt: m.lastReadAt,
});

/** Shape sent to the app: members, the last message and how many messages the viewer hasn't read. */
async function present(row: any, viewerId: string) {
  const mine = row.members.find((m: any) => m.userId === viewerId);
  // Messages the viewer cleared are gone for them.
  const last =
    row.messages[0] &&
    (!mine.clearedAt || row.messages[0].createdAt > mine.clearedAt)
      ? row.messages[0]
      : null;
  const unreadCount = await prisma.message.count({
    where: {
      conversationId: row.id,
      senderId: { not: viewerId },
      isDeleted: false,
      createdAt: { gt: mine.lastReadAt },
    },
  });
  return {
    id: row.id,
    isGroup: row.isGroup,
    title: row.title,
    iconUrl: row.iconUrl,
    createdById: row.createdById,
    members: row.members.map((m: any) => presentMember(row, m)),
    lastMessage: last ? preview(last) : null,
    lastMessageMine: !!last && last.senderId === viewerId,
    lastMessageAt: row.lastMessageAt,
    unreadCount,
    muted: !!mine.mutedAt,
  };
}

/** A message as the app sees it. [others] are the other members, for "Seen". */
function presentMessage(
  m: any,
  others: { lastReadAt: Date }[],
  viewerId: string,
) {
  const gone = m.isDeleted;
  return {
    id: m.id,
    conversationId: m.conversationId,
    sender: m.sender,
    type: gone ? "TEXT" : m.type,
    content: gone ? "" : m.content,
    fileUrl: !gone && m.filePath ? `/api/conversations/files/${m.id}` : null,
    fileName: gone ? null : m.fileName,
    mimeType: gone ? null : m.mimeType,
    fileSize: gone ? null : m.fileSize,
    width: gone ? null : m.width,
    height: gone ? null : m.height,
    latitude: gone ? null : m.latitude,
    longitude: gone ? null : m.longitude,
    liveUntil: gone ? null : m.liveUntil,
    locationUpdatedAt: gone ? null : m.locationUpdatedAt,
    isDeleted: gone,
    editedAt: gone ? null : m.editedAt,
    forwarded: !gone && m.forwarded,
    replyTo:
      !gone && m.replyTo
        ? {
            id: m.replyTo.id,
            senderUsername: m.replyTo.sender.username,
            text: preview(m.replyTo),
            type: m.replyTo.isDeleted ? "TEXT" : m.replyTo.type,
            // Pictures are shown in the quote; the same members-only address as the original.
            imageUrl:
              !m.replyTo.isDeleted &&
              (m.replyTo.type === "IMAGE" || m.replyTo.type === "GIF")
                ? `/api/conversations/files/${m.replyTo.id}`
                : null,
          }
        : null,
    reactions: gone
      ? []
      : REACTIONS.map((emoji) => {
          const these = (m.reactions ?? []).filter(
            (r: any) => r.emoji === emoji,
          );
          return {
            emoji,
            count: these.length,
            mine: these.some((r: any) => r.userId === viewerId),
          };
        }).filter((r) => r.count > 0),
    isRead:
      others.length > 0 && others.every((o) => o.lastReadAt >= m.createdAt),
    createdAt: m.createdAt,
  };
}

/** The conversation, only if [userId] belongs to it. Outsiders get the same answer as for a missing one. */
async function membership(conversationId: string, userId: string) {
  const row = await prisma.conversation.findFirst({
    where: { id: conversationId, members: { some: { userId } } },
    include: conversationInclude(userId),
  });
  if (!row) throw fail(404, "Conversation not found");
  return row;
}

async function findPeople(usernames: string[]) {
  const people = await prisma.user.findMany({
    where: { username: { in: usernames }, isBanned: false },
    select: person,
  });
  if (people.length !== usernames.length) throw fail(404, "User not found");
  return people;
}

/**
 * Who is typing, kept in memory (the API is a single process): conversation id -> user id -> when and who.
 * The app repeats the call every couple of seconds while typing, so an entry that isn't renewed expires.
 */
const TYPING_MS = 6_000;
const typing = new Map<string, Map<string, { username: string; at: number }>>();

function setTyping(
  conversationId: string,
  userId: string,
  username: string | null,
) {
  const room = typing.get(conversationId) ?? new Map();
  if (username) room.set(userId, { username, at: Date.now() });
  else room.delete(userId);
  if (room.size) typing.set(conversationId, room);
  else typing.delete(conversationId);
}

function typingIn(conversationId: string, viewerId: string): string[] {
  const room = typing.get(conversationId);
  if (!room) return [];
  const names: string[] = [];
  room.forEach((entry, userId) => {
    if (Date.now() - entry.at > TYPING_MS) room.delete(userId);
    else if (userId !== viewerId) names.push(entry.username);
  });
  if (!room.size) typing.delete(conversationId);
  return names;
}

/** Saves a new message and moves the conversation to the top of everyone's inbox. */
async function post(
  conversationId: string,
  senderId: string,
  data: Record<string, any>,
) {
  setTyping(conversationId, senderId, null); // what they were typing has arrived
  const createdAt = new Date();
  const [message] = await prisma.$transaction([
    prisma.message.create({
      data: { content: "", ...data, conversationId, senderId, createdAt },
      include: messageInclude,
    }),
    prisma.conversation.update({
      where: { id: conversationId },
      data: { lastMessageAt: createdAt },
    }),
    prisma.conversationMember.updateMany({
      where: { conversationId, userId: senderId },
      data: { lastReadAt: createdAt },
    }),
  ]);
  pushMessage(message).catch((e) => console.error("Message push failed:", e));
  return { message: presentMessage(message, [], senderId) };
}

/** A new chat message buzzes the others, unless they muted the chat. It isn't listed with the notifications. */
async function pushMessage(message: any) {
  const conversation = await prisma.conversation.findUnique({
    where: { id: message.conversationId },
    select: {
      isGroup: true,
      title: true,
      members: {
        where: { userId: { not: message.senderId }, mutedAt: null },
        select: { userId: true },
      },
    },
  });
  if (!conversation) return;
  const sender = message.sender.displayName || message.sender.username;
  const body = preview(message).slice(0, 200);
  await Promise.all(
    conversation.members.map((m) =>
      push(m.userId, {
        type: "message",
        title: conversation.isGroup ? conversation.title || "Group" : sender,
        body: conversation.isGroup ? `${sender}: ${body}` : body,
        conversationId: message.conversationId,
      }),
    ),
  );
}

const coordinates = (body: any) => {
  const latitude = Number(body?.latitude);
  const longitude = Number(body?.longitude);
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    Math.abs(latitude) > 90 ||
    Math.abs(longitude) > 180
  ) {
    throw fail(400, "That location is not valid");
  }
  return { latitude, longitude };
};

const removeFile = (filePath?: string | null) => {
  if (filePath)
    fs.rm(
      path.join(CHAT_UPLOAD_DIR, path.basename(filePath)),
      { force: true },
      () => {},
    );
};

/** Group icons are public files, like avatars; a replaced one is removed from disk. */
const removeIcon = (iconUrl?: string | null) => {
  if (iconUrl)
    fs.rm(
      path.join(UPLOAD_DIR, "images", path.basename(iconUrl)),
      { force: true },
      () => {},
    );
};

const iconUpload = multer({
  storage: multer.diskStorage({
    destination: TMP_DIR,
    filename: (_req, _file, cb) => cb(null, uuidv4()),
  }),
  limits: { fileSize: 15 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) =>
    cb(null, /^image\/(jpeg|png|webp|heic|heif)$/.test(file.mimetype)),
}).single("image");

/** The name people know a group by. */
const groupName = (title: string | null) =>
  title ? `“${title}”` : "your group";

/** Tells every other member about a change to the group. */
function tellGroup(
  conversation: { id: string; members: { userId: string }[] },
  actorId: string,
  type: "group_renamed" | "group_icon",
  sentence: string,
) {
  conversation.members.forEach((m) =>
    notify({
      type,
      actorId,
      recipientId: m.userId,
      conversationId: conversation.id,
      sentence,
    }),
  );
}

/** A group the user belongs to; one-to-one chats have no name or icon of their own. */
async function group(conversationId: string, userId: string) {
  const row = await membership(conversationId, userId);
  if (!row.isGroup) throw fail(400, "Only groups can be changed");
  return row;
}

const router = Router();
router.use(authenticate);

// Sending and creating are limited per account so nobody can flood an inbox.
const writeLimiter = rateLimit({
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

// Streamed to disk, never held in RAM.
const upload = multer({
  storage: multer.diskStorage({
    destination: TMP_DIR,
    filename: (_req, _file, cb) => cb(null, uuidv4()),
  }),
  limits: { fileSize: MAX_FILE_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => cb(null, !!FILE_TYPES[file.mimetype]),
}).single("file");
const cleanupTemp: import("express").RequestHandler = (req, res, next) => {
  res.on("close", () => {
    if (req.file) fs.rm(req.file.path, { force: true }, () => {});
  });
  next();
};

/** My conversations, newest activity first. A direct chat appears once something was said in it. */
router.get(
  "/",
  handle(async (req) => {
    const userId = req.user!.userId;
    const rows = await prisma.conversation.findMany({
      where: {
        members: { some: { userId } },
        OR: [{ isGroup: true }, { messages: { some: {} } }],
      },
      orderBy: { lastMessageAt: "desc" },
      take: 50,
      include: conversationInclude(userId),
    });
    const conversations = await Promise.all(
      rows.map((r) => present(r, userId)),
    );
    // A cleared one-to-one chat leaves the inbox until someone writes again.
    return {
      conversations: conversations.filter(
        (c) => c.isGroup || c.lastMessage !== null,
      ),
    };
  }),
);

/** Unread messages across all conversations that aren't muted, for the badge. */
router.get(
  "/unread-count",
  handle(async (req) => {
    const userId = req.user!.userId;
    const memberships = await prisma.conversationMember.findMany({
      where: { userId, mutedAt: null },
      select: { conversationId: true, lastReadAt: true },
    });
    if (!memberships.length) return { count: 0 };
    const count = await prisma.message.count({
      where: {
        senderId: { not: userId },
        isDeleted: false,
        OR: memberships.map((m) => ({
          conversationId: m.conversationId,
          createdAt: { gt: m.lastReadAt },
        })),
      },
    });
    return { count };
  }),
);

/**
 * Who to message, closest first. Everyone you follow, who follows you or has written to you, ranked by how
 * much the two of you interact: messages count most, then comments, then likes; following adds a base.
 */
router.get(
  "/people",
  handle(async (req) => {
    const userId = req.user!.userId;
    const since = new Date(Date.now() - 180 * 24 * 60 * 60 * 1000);
    const recent = { createdAt: { gt: since } };

    const [
      following,
      followers,
      chats,
      myComments,
      theirComments,
      myLikes,
      theirLikes,
    ] = await Promise.all([
      prisma.follow.findMany({
        where: { followerId: userId },
        select: { followingId: true },
        take: 500,
      }),
      prisma.follow.findMany({
        where: { followingId: userId },
        select: { followerId: true },
        take: 500,
      }),
      prisma.conversation.findMany({
        where: {
          isGroup: false,
          members: { some: { userId } },
          messages: { some: {} },
        },
        select: {
          members: { select: { userId: true } },
          _count: { select: { messages: { where: recent } } },
        },
        take: 200,
      }),
      prisma.comment.findMany({
        where: { ...recent, userId, post: { userId: { not: userId } } },
        select: { post: { select: { userId: true } } },
        take: 500,
      }),
      prisma.comment.findMany({
        where: { ...recent, userId: { not: userId }, post: { userId } },
        select: { userId: true },
        take: 500,
      }),
      prisma.vote.findMany({
        where: {
          ...recent,
          userId,
          voteType: 1,
          post: { userId: { not: userId } },
        },
        select: { post: { select: { userId: true } } },
        take: 500,
      }),
      prisma.vote.findMany({
        where: {
          ...recent,
          userId: { not: userId },
          voteType: 1,
          post: { userId },
        },
        select: { userId: true },
        take: 500,
      }),
    ]);

    const followingIds = new Set(following.map((f) => f.followingId));
    const followerIds = new Set(followers.map((f) => f.followerId));
    const score = new Map<string, number>();
    const add = (id: string, points: number) =>
      score.set(id, (score.get(id) ?? 0) + points);
    followingIds.forEach((id) => add(id, 5));
    followerIds.forEach((id) => add(id, 5));
    chats.forEach((c) => {
      const other = c.members.find((m) => m.userId !== userId);
      if (other) add(other.userId, 10 + 3 * c._count.messages);
    });
    // Likes and comments only rank people already connected; they don't add strangers to the list.
    const boost = (id: string, points: number) => {
      if (score.has(id)) add(id, points);
    };
    myComments.forEach((c) => boost(c.post.userId, 2));
    theirComments.forEach((c) => boost(c.userId, 2));
    myLikes.forEach((v) => boost(v.post.userId, 1));
    theirLikes.forEach((v) => boost(v.userId, 1));

    const ranked = [...score.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 300)
      .map(([id]) => id);
    const found = await prisma.user.findMany({
      where: { id: { in: ranked }, isBanned: false },
      select: member,
    });
    const byId = new Map(found.map((u) => [u.id, u]));
    return {
      people: ranked.flatMap((id) => {
        const user = byId.get(id);
        if (!user) return [];
        const mutual = followingIds.has(id) && followerIds.has(id);
        const relation = mutual
          ? "Mutual"
          : followingIds.has(id)
            ? "Following"
            : followerIds.has(id)
              ? "Follows you"
              : null;
        return [{ ...withPresence(user), relation }];
      }),
    };
  }),
);

/** Opens the one-to-one chat with a user, creating it the first time. */
router.post(
  "/direct",
  writeLimiter,
  handle(async (req) => {
    const userId = req.user!.userId;
    const username = String(req.body?.username ?? "").trim();
    if (!username) throw fail(400, "Choose who to message");
    const [other] = await findPeople([username]);
    if (other.id === userId) throw fail(400, "You can't message yourself");

    const directKey = [userId, other.id].sort().join(":");
    const row = await prisma.conversation.upsert({
      where: { directKey },
      create: {
        directKey,
        createdById: userId,
        members: { create: [{ userId }, { userId: other.id }] },
      },
      update: {},
      include: conversationInclude(userId),
    });
    return { conversation: await present(row, userId) };
  }),
);

/** Starts a group. Only people you follow, who follow you, or who have written to you can be added. */
router.post(
  "/group",
  writeLimiter,
  handle(async (req) => {
    const userId = req.user!.userId;
    const list: unknown = req.body?.usernames;
    if (!Array.isArray(list)) throw fail(400, "Choose people for the group");
    const usernames = [
      ...new Set(list.map((u) => String(u).trim()).filter(Boolean)),
    ];
    if (usernames.length >= MAX_MEMBERS)
      throw fail(400, `A group can have up to ${MAX_MEMBERS} people`);

    const others = (await findPeople(usernames)).filter((p) => p.id !== userId);
    if (others.length < 2)
      throw fail(400, "Pick at least two people for a group");

    const ids = others.map((p) => p.id);
    const links = await prisma.follow.findMany({
      where: {
        OR: [
          { followerId: userId, followingId: { in: ids } },
          { followingId: userId, followerId: { in: ids } },
        ],
      },
      select: { followerId: true, followingId: true },
    });
    const connected = new Set(
      links.map((l) =>
        l.followerId === userId ? l.followingId : l.followerId,
      ),
    );
    const written = await prisma.message.findMany({
      where: {
        senderId: { in: ids },
        conversation: { isGroup: false, members: { some: { userId } } },
      },
      distinct: ["senderId"],
      select: { senderId: true },
    });
    written.forEach((m) => connected.add(m.senderId));
    if (ids.some((id) => !connected.has(id)))
      throw fail(
        403,
        "You can only add followers, people you follow or people who have messaged you",
      );

    const title =
      typeof req.body?.title === "string"
        ? req.body.title.trim().slice(0, 80)
        : "";
    const row = await prisma.conversation.create({
      data: {
        isGroup: true,
        title: title || null,
        createdById: userId,
        members: { create: [userId, ...ids].map((id) => ({ userId: id })) },
      },
      include: conversationInclude(userId),
    });
    ids.forEach((id) =>
      notify({
        type: "group_added",
        actorId: userId,
        recipientId: id,
        conversationId: row.id,
      }),
    );
    return { conversation: await present(row, userId) };
  }),
);

/** An attachment, only for members of its conversation. */
router.get("/files/:messageId", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthenticatedRequest).user!.userId;
    const m = await prisma.message.findFirst({
      where: {
        id: req.params.messageId,
        isDeleted: false,
        conversation: { members: { some: { userId } } },
      },
    });
    if (!m?.filePath)
      return void res
        .status(404)
        .json({ success: false, error: "File not found" });
    const inline = m.type === "IMAGE" || m.type === "GIF";
    res.sendFile(path.join(CHAT_UPLOAD_DIR, path.basename(m.filePath)), {
      headers: {
        "Content-Type": m.mimeType || "application/octet-stream",
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(m.fileName || "file")}`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=604800",
      },
    });
  } catch (e: any) {
    const err = apiError(e);
    res.status(err.status).json({ success: false, error: err.message });
  }
});

/** Removes my own message, and its file, for everyone. */
router.delete(
  "/messages/:messageId",
  handle(async (req) => {
    const m = await prisma.message.findFirst({
      where: { id: req.params.messageId, senderId: req.user!.userId },
    });
    if (!m) throw fail(404, "Message not found");
    await prisma.message.update({
      where: { id: m.id },
      data: {
        isDeleted: true,
        content: "",
        filePath: null,
        fileName: null,
        latitude: null,
        longitude: null,
        liveUntil: null,
      },
    });
    await prisma.messageReaction.deleteMany({ where: { messageId: m.id } });
    removeFile(m.filePath);
    return { deleted: true };
  }),
);

/** A message the viewer is allowed to see: in one of their conversations and not deleted. */
async function visibleMessage(messageId: string, userId: string) {
  const m = await prisma.message.findFirst({
    where: {
      id: messageId,
      isDeleted: false,
      ...notHidden(userId),
      conversation: { members: { some: { userId } } },
    },
  });
  if (!m) throw fail(404, "Message not found");
  return m;
}

/** Changes the words of my own text message. */
router.patch(
  "/messages/:messageId",
  writeLimiter,
  handle(async (req) => {
    const content =
      typeof req.body?.content === "string" ? req.body.content.trim() : "";
    if (!content) throw fail(400, "Write a message first");
    if (content.length > MAX_LENGTH)
      throw fail(400, `Messages can be up to ${MAX_LENGTH} characters`);
    const userId = req.user!.userId;
    const { count } = await prisma.message.updateMany({
      where: {
        id: req.params.messageId,
        senderId: userId,
        type: "TEXT",
        isDeleted: false,
        conversation: { members: { some: { userId } } },
      },
      data: { content, editedAt: new Date() },
    });
    if (!count) throw fail(404, "That message can't be edited");
    return { edited: true };
  }),
);

/** Delete for me. */
router.post(
  "/messages/:messageId/hide",
  handle(async (req) => {
    const userId = req.user!.userId;
    const m = await prisma.message.findFirst({
      where: {
        id: req.params.messageId,
        conversation: { members: { some: { userId } } },
      },
    });
    if (!m) throw fail(404, "Message not found");
    await prisma.messageHidden.upsert({
      where: { messageId_userId: { messageId: m.id, userId } },
      create: { messageId: m.id, userId },
      update: {},
    });
    return { hidden: true };
  }),
);

/** Sets my reaction, or removes it when emoji is null. */
router.post(
  "/messages/:messageId/react",
  writeLimiter,
  handle(async (req) => {
    const userId = req.user!.userId;
    const m = await visibleMessage(req.params.messageId, userId);
    const emoji = req.body?.emoji == null ? null : String(req.body.emoji);
    if (emoji === null) {
      await prisma.messageReaction.deleteMany({
        where: { messageId: m.id, userId },
      });
    } else {
      if (!REACTIONS.includes(emoji))
        throw fail(400, "That reaction isn't available");
      await prisma.messageReaction.upsert({
        where: { messageId_userId: { messageId: m.id, userId } },
        create: { messageId: m.id, userId, emoji },
        update: { emoji },
      });
    }
    return { ok: true };
  }),
);

/** Copies a message into other conversations I belong to. Each copy gets its own file. */
router.post(
  "/messages/:messageId/forward",
  writeLimiter,
  handle(async (req) => {
    const userId = req.user!.userId;
    const m = await visibleMessage(req.params.messageId, userId);
    const list: unknown = req.body?.conversationIds;
    if (!Array.isArray(list) || !list.length || list.length > 10)
      throw fail(400, "Choose up to 10 chats");
    const targets = await Promise.all(
      [...new Set(list.map(String))].map((id) => membership(id, userId)),
    );

    for (const target of targets) {
      let filePath: string | null = null;
      if (m.filePath) {
        filePath = `${uuidv4()}${path.extname(m.filePath)}`;
        await fs.promises.copyFile(
          path.join(CHAT_UPLOAD_DIR, path.basename(m.filePath)),
          path.join(CHAT_UPLOAD_DIR, filePath),
        );
      }
      await post(target.id, userId, {
        // Someone else's live position is only passed on as the spot it was at.
        type: m.type === "LIVE_LOCATION" ? "LOCATION" : m.type,
        content: m.content,
        filePath,
        fileName: m.fileName,
        mimeType: m.mimeType,
        fileSize: m.fileSize,
        width: m.width,
        height: m.height,
        latitude: m.latitude,
        longitude: m.longitude,
        forwarded: true,
      });
    }
    return { forwarded: targets.length };
  }),
);

/** The sender's phone moving a live location. */
router.patch(
  "/messages/:messageId/location",
  handle(async (req) => {
    const userId = req.user!.userId;
    const { count } = await prisma.message.updateMany({
      where: {
        id: req.params.messageId,
        senderId: userId,
        type: "LIVE_LOCATION",
        isDeleted: false,
        liveUntil: { gt: new Date() },
        conversation: { members: { some: { userId } } },
      },
      data: { ...coordinates(req.body), locationUpdatedAt: new Date() },
    });
    if (!count) throw fail(410, "Live location sharing has ended");
    return { updated: true };
  }),
);

router.post(
  "/messages/:messageId/stop-live",
  handle(async (req) => {
    await prisma.message.updateMany({
      where: {
        id: req.params.messageId,
        senderId: req.user!.userId,
        type: "LIVE_LOCATION",
        liveUntil: { gt: new Date() },
      },
      data: { liveUntil: new Date() },
    });
    return { stopped: true };
  }),
);

router.get(
  "/:id",
  handle(async (req) => {
    const userId = req.user!.userId;
    return {
      conversation: await present(
        await membership(req.params.id, userId),
        userId,
      ),
    };
  }),
);

/** Newest first; pass nextCursor back for older messages. */
router.get(
  "/:id/messages",
  handle(async (req) => {
    const userId = req.user!.userId;
    const conversation = await membership(req.params.id, userId);
    const mine = conversation.members.find((m) => m.userId === userId)!;
    const limit = Math.min(
      Math.max(parseInt(String(req.query.limit || "30"), 10) || 30, 1),
      50,
    );
    const cursor = req.query.cursor ? String(req.query.cursor) : undefined;

    const rows = await prisma.message.findMany({
      where: {
        conversationId: conversation.id,
        ...notHidden(userId),
        ...(mine.clearedAt ? { createdAt: { gt: mine.clearedAt } } : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      include: messageInclude,
    });
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const others = conversation.members.filter((m) => m.userId !== userId);

    return {
      messages: page.map((m) => presentMessage(m, others, userId)),
      nextCursor: hasMore ? page[page.length - 1].id : null,
      hasMore,
      typing: typingIn(conversation.id, userId),
      // Keeps "online" current in an open chat.
      members: conversation.members.map((m) =>
        presentMember(conversation, m),
      ),
    };
  }),
);

router.post(
  "/:id/typing",
  handle(async (req) => {
    const userId = req.user!.userId;
    const member = await prisma.conversationMember.findUnique({
      where: {
        conversationId_userId: { conversationId: req.params.id, userId },
      },
      select: { user: { select: { username: true } } },
    });
    if (!member) throw fail(404, "Conversation not found");
    setTyping(
      req.params.id,
      userId,
      req.body?.typing === false ? null : member.user.username,
    );
    return { ok: true };
  }),
);

/** Recent photos, GIFs, videos and documents, for the chat's details. */
router.get(
  "/:id/media",
  handle(async (req) => {
    const userId = req.user!.userId;
    const conversation = await membership(req.params.id, userId);
    const mine = conversation.members.find((m) => m.userId === userId)!;
    const rows = await prisma.message.findMany({
      where: {
        conversationId: conversation.id,
        isDeleted: false,
        type: { in: ["IMAGE", "GIF", "VIDEO", "FILE"] },
        ...notHidden(userId),
        ...(mine.clearedAt ? { createdAt: { gt: mine.clearedAt } } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: 60,
      include: messageInclude,
    });
    return { messages: rows.map((m) => presentMessage(m, [], userId)) };
  }),
);

router.post(
  "/:id/messages",
  writeLimiter,
  handle(async (req) => {
    const userId = req.user!.userId;
    const conversation = await membership(req.params.id, userId);
    const content =
      typeof req.body?.content === "string" ? req.body.content.trim() : "";
    if (!content) throw fail(400, "Write a message first");
    if (content.length > MAX_LENGTH)
      throw fail(400, `Messages can be up to ${MAX_LENGTH} characters`);
    let replyToId: string | undefined;
    if (req.body?.replyTo) {
      const target = await prisma.message.findFirst({
        where: {
          id: String(req.body.replyTo),
          conversationId: conversation.id,
          isDeleted: false,
        },
      });
      if (!target) throw fail(400, "That message isn't here any more");
      replyToId = target.id;
    }
    return post(conversation.id, userId, { content, replyToId });
  }),
);

/** One photo, GIF, video or document per message, in the "file" field. */
router.post(
  "/:id/attachments",
  writeLimiter,
  cleanupTemp,
  upload,
  handle(async (req) => {
    const userId = req.user!.userId;
    const conversation = await membership(req.params.id, userId);
    const file = req.file;
    if (!file) throw fail(400, "That type of file can't be sent");

    // Multer reads names as latin1.
    const original = Buffer.from(file.originalname, "latin1")
      .toString("utf8")
      .replace(/[\\/\0]/g, "_")
      .slice(-200);
    let mimeType = file.mimetype;
    let ext = FILE_TYPES[mimeType];
    let type = mimeType.startsWith("video/") ? "VIDEO" : "FILE";
    let width: number | undefined;
    let height: number | undefined;
    let photo: Buffer | undefined;

    if (
      ["image/jpeg", "image/png", "image/webp", "image/gif"].includes(mimeType)
    ) {
      try {
        if (mimeType === "image/gif") {
          type = "GIF";
          const info = await sharp(file.path).metadata();
          width = info.width;
          height = info.height;
        } else {
          type = "IMAGE";
          // Re-encoding also drops EXIF data, including where the photo was taken.
          const { data, info } = await sharp(file.path)
            .rotate()
            .resize({
              width: 2048,
              height: 2048,
              fit: "inside",
              withoutEnlargement: true,
            })
            .jpeg({ quality: 85 })
            .toBuffer({ resolveWithObject: true });
          photo = data;
          width = info.width;
          height = info.height;
          mimeType = "image/jpeg";
          ext = "jpg";
        }
      } catch {
        throw fail(400, "Couldn't read that image");
      }
    }

    const filePath = `${uuidv4()}.${ext}`;
    const dest = path.join(CHAT_UPLOAD_DIR, filePath);
    if (photo) await fs.promises.writeFile(dest, photo);
    else
      await fs.promises
        .rename(file.path, dest)
        .catch(() => fs.promises.copyFile(file.path, dest)); // other filesystem

    try {
      return await post(conversation.id, userId, {
        type,
        filePath,
        mimeType,
        width,
        height,
        fileName: original || `file.${ext}`,
        fileSize: photo?.length ?? file.size,
      });
    } catch (e) {
      removeFile(filePath);
      throw e;
    }
  }),
);

/** A place; with liveMinutes it keeps moving with the sender until that time is up. */
router.post(
  "/:id/location",
  writeLimiter,
  handle(async (req) => {
    const userId = req.user!.userId;
    const conversation = await membership(req.params.id, userId);
    const spot = coordinates(req.body);
    const minutes =
      req.body?.liveMinutes == null ? null : Number(req.body.liveMinutes);
    if (minutes !== null && !LIVE_MINUTES.includes(minutes))
      throw fail(400, "Choose how long to share for");
    const now = new Date();
    if (minutes !== null) {
      // One live share per person per chat.
      await prisma.message.updateMany({
        where: {
          conversationId: conversation.id,
          senderId: userId,
          type: "LIVE_LOCATION",
          liveUntil: { gt: now },
        },
        data: { liveUntil: now },
      });
    }
    return post(conversation.id, userId, {
      ...spot,
      type: minutes === null ? "LOCATION" : "LIVE_LOCATION",
      liveUntil:
        minutes === null ? null : new Date(now.getTime() + minutes * 60_000),
      locationUpdatedAt: now,
    });
  }),
);

router.post(
  "/:id/read",
  handle(async (req) => {
    const { count } = await prisma.conversationMember.updateMany({
      where: { conversationId: req.params.id, userId: req.user!.userId },
      data: { lastReadAt: new Date() },
    });
    if (!count) throw fail(404, "Conversation not found");
    return { read: true };
  }),
);

router.post(
  "/:id/mute",
  handle(async (req) => {
    const muted = req.body?.muted === true;
    const { count } = await prisma.conversationMember.updateMany({
      where: { conversationId: req.params.id, userId: req.user!.userId },
      data: { mutedAt: muted ? new Date() : null },
    });
    if (!count) throw fail(404, "Conversation not found");
    return { muted };
  }),
);

/** Clears the history for me only. */
router.post(
  "/:id/clear",
  handle(async (req) => {
    const now = new Date();
    const { count } = await prisma.conversationMember.updateMany({
      where: { conversationId: req.params.id, userId: req.user!.userId },
      data: { clearedAt: now, lastReadAt: now },
    });
    if (!count) throw fail(404, "Conversation not found");
    return { cleared: true };
  }),
);

/** Leaves a group. The last person out removes it, files included. */
router.delete(
  "/:id/members/me",
  handle(async (req) => {
    const conversation = await membership(req.params.id, req.user!.userId);
    if (!conversation.isGroup) throw fail(400, "Only groups can be left");
    await prisma.conversationMember.deleteMany({
      where: { conversationId: conversation.id, userId: req.user!.userId },
    });
    if (conversation.members.length <= 1) {
      const files = await prisma.message.findMany({
        where: { conversationId: conversation.id, filePath: { not: null } },
        select: { filePath: true },
      });
      await prisma.conversation.delete({ where: { id: conversation.id } });
      files.forEach((f) => removeFile(f.filePath));
      removeIcon(conversation.iconUrl);
    } else {
      // A group always has an admin: the longest-standing member takes over.
      const rest = conversation.members.filter(
        (m) => m.userId !== req.user!.userId,
      );
      if (!rest.some((m) => isAdmin(conversation, m))) {
        await prisma.conversationMember.update({
          where: { id: rest[0].id },
          data: { isAdmin: true },
        });
        notify({
          type: "group_admin",
          actorId: req.user!.userId,
          recipientId: rest[0].userId,
          conversationId: conversation.id,
          sentence: `left ${groupName(conversation.title)}, so you're now an admin`,
        });
      }
    }
    return { left: true };
  }),
);

/** Renames a group; any member can. An empty name goes back to listing the members. */
router.patch(
  "/:id",
  writeLimiter,
  handle(async (req) => {
    const userId = req.user!.userId;
    if (typeof req.body?.title !== "string")
      throw fail(400, "Enter a group name");
    const conversation = await group(req.params.id, userId);
    const { id } = conversation;
    const title = req.body.title.trim().slice(0, 80) || null;
    if (title !== conversation.title) {
      await prisma.conversation.update({ where: { id }, data: { title } });
      tellGroup(
        conversation,
        userId,
        "group_renamed",
        title ? `renamed the group to “${title}”` : "removed the group's name",
      );
    }
    return {
      conversation: await present(await membership(id, userId), userId),
    };
  }),
);

/** Sets a group's picture from the "image" field; any member can. */
router.put(
  "/:id/icon",
  writeLimiter,
  cleanupTemp,
  iconUpload,
  handle(async (req) => {
    const userId = req.user!.userId;
    const conversation = await group(req.params.id, userId);
    if (!req.file) throw fail(400, "Choose a JPEG, PNG, WebP or HEIC photo");
    let data: Buffer;
    try {
      data = await sharp(req.file.path)
        .rotate()
        .resize({ width: 512, height: 512, fit: "cover" })
        .jpeg({ quality: 85 })
        .toBuffer();
    } catch {
      throw fail(400, "Couldn't read that image");
    }
    const iconUrl = await saveUpload("images", `group-icon-${uuidv4()}.jpg`, data);
    await prisma.conversation.update({
      where: { id: conversation.id },
      data: { iconUrl },
    });
    removeIcon(conversation.iconUrl);
    tellGroup(
      conversation,
      userId,
      "group_icon",
      `changed the icon of ${groupName(conversation.title)}`,
    );
    return {
      conversation: await present(
        await membership(conversation.id, userId),
        userId,
      ),
    };
  }),
);

/** Makes a member an admin, or takes that back. Only admins can; the creator always stays one. */
router.post(
  "/:id/admins",
  writeLimiter,
  handle(async (req) => {
    const userId = req.user!.userId;
    const conversation = await group(req.params.id, userId);
    const me = conversation.members.find((m) => m.userId === userId)!;
    if (!isAdmin(conversation, me))
      throw fail(403, "Only an admin can change admins");
    const target = conversation.members.find(
      (m) => m.userId === String(req.body?.userId),
    );
    if (!target) throw fail(404, "That person isn't in this group");
    const admin = req.body?.admin === true;
    if (!admin && target.userId === conversation.createdById)
      throw fail(403, "The group's creator is always an admin");
    if (admin !== isAdmin(conversation, target)) {
      await prisma.conversationMember.update({
        where: { id: target.id },
        data: { isAdmin: admin },
      });
      notify({
        type: admin ? "group_admin" : "group_admin_removed",
        actorId: userId,
        recipientId: target.userId,
        conversationId: conversation.id,
        sentence: admin
          ? `made you an admin of ${groupName(conversation.title)}`
          : `removed you as an admin of ${groupName(conversation.title)}`,
      });
    }
    return {
      conversation: await present(
        await membership(conversation.id, userId),
        userId,
      ),
    };
  }),
);

export default router;
