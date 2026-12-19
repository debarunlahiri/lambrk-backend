import { suggestReplies } from "../ai/suggestedReplies";
import { aiFeatureOn, aiUsage, chargeAiReply, hasAiReplies, isAiFeature, setAiFeature } from "../ai/replyQuota";
import { screen, screenChatReport } from "../ai/moderation";
import { catchUp, summaryLimiter } from "../ai/summaries";
import { emitToConversation, onLocation } from "../../realtime/socket";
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
import { mentionedNames, notify, push } from "../notifications/notify";
import { chatData } from "../notifications/context";
import { withPresence } from "../../utils/presence";
import { linkPreview } from "../../utils/linkPreview";
import { isBlocked } from "../../utils/privacy";
import { CHILD_SAFETY, fileChildSafetyReport } from "../safety/report";
import { encryptedNow, isEncrypted, MAX_ENCRYPTED_LENGTH } from "../../utils/e2ee";

/**
 * Direct messages and group chats. There is no socket server: the app polls.
 * Every route needs a signed-in user, and only members can see or change a conversation.
 * Attachments are private: they are stored outside /uploads and served only to members.
 */

const MAX_MEMBERS = 32;
const MAX_LENGTH = 2000;
/** Passed on this often, a message is labelled "Forwarded many times" and goes to one chat at a time. */
const MANY_FORWARDS = 5;
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const LIVE_MINUTES = [15, 60, 480];
const MUTE_HOURS = [1, 8, 168];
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
  removalVotes: { select: { voterId: true } },
  community: { select: { id: true, name: true } },
  joinRequests: { select: { userId: true } },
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
  if (isEncrypted(m.content)) return "Encrypted message";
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

/**
 * Where a vote to remove the creator stands, or null when there's no creator left in the group to
 * vote on. It passes with more than half of everyone else, and never on a single person's say.
 */
function creatorVote(
  conversation: {
    isGroup: boolean;
    createdById: string;
    members: { userId: string }[];
    removalVotes: { voterId: string }[];
  },
  viewerId: string,
) {
  const { createdById, members, removalVotes } = conversation;
  if (!conversation.isGroup || !members.some((m) => m.userId === createdById))
    return null;
  const voters = members.filter((m) => m.userId !== createdById);
  // Votes of people who have since gone don't count.
  const cast = removalVotes.filter((v) =>
    voters.some((m) => m.userId === v.voterId),
  );
  return {
    count: cast.length,
    needed: Math.max(2, Math.floor(voters.length / 2) + 1),
    mine: cast.some((v) => v.voterId === viewerId),
  };
}

/** A timed mute stops counting when its time is up; nothing has to clear it. */
const isMuted = (m: { mutedAt: Date | null; mutedUntil: Date | null }) =>
  !!m.mutedAt && (!m.mutedUntil || m.mutedUntil > new Date());

/** The same test, for queries: memberships that should still be told about messages. */
const notMuted = () => ({
  OR: [{ mutedAt: null }, { mutedUntil: { lte: new Date() } }],
});

/** A member as the app sees them. */
const presentMember = (conversation: any, m: any) => ({
  ...withPresence(m.user),
  isAdmin: isAdmin(conversation, m),
  // For each message's "Seen" and "Received".
  lastReadAt: m.lastReadAt,
  lastDeliveredAt: m.lastDeliveredAt,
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
    encrypted: await encryptedNow(row),
    title: row.title,
    iconUrl: row.iconUrl,
    createdById: row.createdById,
    creatorVote: creatorVote(row, viewerId),
    community: row.community,
    // Only admins can answer them, so only they are told there are any.
    joinRequests: isAdmin(row, mine) ? row.joinRequests.length : 0,
    members: row.members.map((m: any) => presentMember(row, m)),
    lastMessage: last ? preview(last) : null,
    // So the chat list can draw an icon beside the line.
    lastMessageType: last && !last.isDeleted ? last.type : null,
    // Still locked: a member's phone opens it to show the words in the chat list.
    lastSealed: last && !last.isDeleted && isEncrypted(last.content) ? { content: last.content, senderId: last.senderId } : null,
    lastMessageMine: !!last && last.senderId === viewerId,
    lastMessageAt: row.lastMessageAt,
    unreadCount,
    muted: isMuted(mine),
    mutedUntil: isMuted(mine) ? mine.mutedUntil : null,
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
    // Said by the server, so a phone with a wrong clock still sees a stopped share as stopped.
    liveEnded: !gone && !!m.liveUntil && m.liveUntil.getTime() <= Date.now(),
    speed: gone ? null : m.speed,
    // Seconds since the position last moved on, by the server's clock.
    locationAge: !gone && m.locationUpdatedAt ? Math.max(0, Math.round((Date.now() - m.locationUpdatedAt.getTime()) / 1000)) : null,
    locationUpdatedAt: gone ? null : m.locationUpdatedAt,
    isDeleted: gone,
    editedAt: gone ? null : m.editedAt,
    forwarded: !gone && m.forwarded,
    forwardCount: gone ? 0 : m.forwardCount,
    replyTo:
      !gone && m.replyTo
        ? {
            id: m.replyTo.id,
            senderUsername: m.replyTo.sender.username,
            text: preview(m.replyTo),
            sealed:
              !m.replyTo.isDeleted && isEncrypted(m.replyTo.content)
                ? { content: m.replyTo.content, senderId: m.replyTo.senderId }
                : null,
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

/** Records that everything sent to [userId] so far is now on their device. */
const delivered = (userId: string) =>
  prisma.conversationMember.updateMany({
    where: { userId },
    data: { lastDeliveredAt: new Date() },
  });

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
  emitToConversation(conversationId, { t: "chat" }).catch(() => {});
  // Spam rules only: the same words or link sent again and again, or to many chats.
  if (message.content && !isEncrypted(message.content)) {
    screen({ type: "message", id: message.id, userId: senderId, text: message.content, rulesOnly: true, conversationId });
  }
  return { message: presentMessage(message, [], senderId) };
}

/**
 * A new chat message buzzes the others, unless they muted the chat. It isn't listed with the notifications,
 * except for group members named with @username: they are told even when muted, and it is listed.
 */
async function pushMessage(message: any) {
  const conversation = await prisma.conversation.findUnique({
    where: { id: message.conversationId },
    select: {
      isGroup: true,
      title: true,
      members: {
        where: { userId: { not: message.senderId } },
        select: {
          userId: true,
          mutedAt: true,
          mutedUntil: true,
          user: { select: { username: true } },
        },
      },
    },
  });
  if (!conversation) return;
  // A forwarded message names people from wherever it was first written.
  const named = new Set(
    conversation.isGroup && !message.forwarded
      ? mentionedNames(message.content).map((n) => n.toLowerCase())
      : [],
  );
  const mentioned = conversation.members.filter((m) =>
    named.has(m.user.username.toLowerCase()),
  );
  mentioned.forEach((m) =>
    notify({
      type: "group_mention",
      actorId: message.senderId,
      recipientId: m.userId,
      conversationId: message.conversationId,
      messageId: message.id,
      sentence: `mentioned you in ${groupName(conversation.title)}`,
    }),
  );
  const sender = message.sender.displayName || message.sender.username;
  const body = preview(message).slice(0, 200);
  // Those just told of a mention don't get a second buzz for the same message.
  const others = conversation.members.filter(
    (m) => !isMuted(m) && !mentioned.includes(m),
  );
  const data = await chatData(message.id);
  // Quick replies in the message's own language. Only for words: photos, places and the like get the app's defaults.
  let suggestions = "";
  // Only people with AI replies left this month get them; the rest get the app's basic ones.
  const withAi = new Set<string>();
  if (message.type === "TEXT" && !message.isDeleted && message.content?.trim() && !isEncrypted(message.content) && others.length) {
    for (const m of others) if (await hasAiReplies(m.userId)) withAi.add(m.userId);
  }
  if (withAi.size) {
    const recent = await prisma.message.findMany({
      where: { conversationId: message.conversationId, id: { not: message.id }, type: "TEXT", isDeleted: false },
      orderBy: { createdAt: "desc" },
      take: 3,
      select: { content: true },
    });
    const replies = await suggestReplies(
      message.content,
      recent.reverse().map((m) => m.content).filter((c) => c && !isEncrypted(c)) as string[],
    );
    if (replies.length) {
      suggestions = JSON.stringify(replies);
      await Promise.all([...withAi].map((id) => chargeAiReply(id).catch(() => {})));
    }
  }
  // Muted or blocked people don't buzz the phone.
  const quiet = await prisma.userRestriction.findMany({
    where: {
      targetId: message.senderId,
      kind: { in: ["mute", "block", "restrict"] },
      userId: { in: others.map((m) => m.userId) },
    },
    select: { userId: true },
  });
  const silenced = new Set(quiet.map((q) => q.userId));
  await Promise.all(
    others.filter((m) => !silenced.has(m.userId)).map((m) =>
      push(m.userId, {
        ...data,
        type: "message",
        title: conversation.isGroup ? conversation.title || "Group" : sender,
        body: conversation.isGroup ? `${sender}: ${body}` : body,
        conversationId: message.conversationId,
        ...(suggestions && withAi.has(m.userId) ? { suggestions } : {}),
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

/** How fast the sender is moving, in metres a second; null when not said or not believable. */
const speedOf = (value: unknown): number | null => {
  const speed = typeof value === "number" ? value : NaN;
  return speed >= 0 && speed <= 500 ? speed : null;
};

/** A place inside an encrypted message. */
const sealedSpot = (body: any): string => {
  const content = typeof body?.content === "string" ? body.content : "";
  if (!isEncrypted(content) || content.length > MAX_ENCRYPTED_LENGTH) {
    throw fail(409, "This chat is encrypted. Please update the app to share your location here");
  }
  return content;
};

/**
 * The forwarding marks for a copy the app sends itself (encrypted chats). The count is the app's word:
 * the server can't tell which message a locked one was copied from.
 */
const carried = (value: unknown) => {
  const count = Math.min(Math.floor(Number(value)), 100);
  return count > 0 ? { forwarded: true, forwardCount: count } : {};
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

/** Only people you follow, who follow you, or who have written to you can be put in a group. */
async function requireConnected(userId: string, ids: string[]) {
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
    links.map((l) => (l.followerId === userId ? l.followingId : l.followerId)),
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
}

/**
 * Removes the creator once enough members have voted for it. Run after anything that changes the
 * votes or how many are needed.
 */
async function settleCreatorVote(conversationId: string, actorId: string) {
  const row = await prisma.conversation.findUnique({
    where: { id: conversationId },
    include: conversationInclude(actorId),
  });
  if (!row) return;
  const vote = creatorVote(row, actorId);
  if (!vote || vote.count < vote.needed) return;

  const creatorId = row.createdById;
  const rest = row.members.filter((m) => m.userId !== creatorId);
  await prisma.$transaction([
    prisma.conversationMember.deleteMany({
      where: { conversationId, userId: creatorId },
    }),
    prisma.creatorRemovalVote.deleteMany({ where: { conversationId } }),
    // Voted out for good: adding them again doesn't bring the protection back.
    prisma.conversation.update({
      where: { id: conversationId },
      data: { createdById: "" },
    }),
    // A group always has an admin: the longest-standing member takes over.
    ...(rest.some((m) => m.isAdmin)
      ? []
      : [
          prisma.conversationMember.update({
            where: { id: rest[0].id },
            data: { isAdmin: true },
          }),
        ]),
  ]);
  notify({
    type: "group_removed",
    actorId,
    recipientId: creatorId,
    sentence: `and other members voted you out of ${groupName(row.title)}`,
  });
}

/** The community, if [userId] has joined it (or runs it). Its groups are for those people only. */
async function joinedCommunity(communityId: string, userId: string) {
  const community = await prisma.community.findUnique({
    where: { id: communityId },
    select: {
      id: true,
      creatorId: true,
      members: { where: { userId }, select: { id: true } },
      bans: { where: { userId }, select: { id: true } },
    },
  });
  if (!community) throw fail(404, "Community not found");
  const runsIt = community.creatorId === userId;
  if (community.bans.length || (!runsIt && !community.members.length))
    throw fail(403, "Join the community first");
  return { ...community, runsIt };
}

/** A group the user belongs to; one-to-one chats have no name or icon of their own. */
async function group(conversationId: string, userId: string) {
  const row = await membership(conversationId, userId);
  if (!row.isGroup) throw fail(400, "Only groups can be changed");
  return row;
}

const router = Router();
router.use(authenticate);

/**
 * Tells the other members' apps to look again once any change to a chat has gone through: the app answers
 * with the ordinary GET. Covers sending, editing, deleting, reacting, reading, typing and the group changes.
 */
const CHAT_PATH = /^\/([0-9a-f]{8}-[0-9a-f-]{27})(?:\/(\w+))?/i;
const MESSAGE_PATH = /^\/messages\/([^/]+)/;
router.use((req, res, next) => {
  if (req.method === "GET") return next();
  res.on("finish", () => {
    if (res.statusCode >= 300) return;
    const actor = (req as any).user?.userId as string | undefined;
    const chat = CHAT_PATH.exec(req.path);
    if (chat) {
      // Sending goes through post(), which tells everyone itself (forwards land in other chats too).
      if (req.method === "POST" && ["messages", "attachments", "location"].includes(chat[2] ?? "")) return;
      const typingOnly = chat[2] === "typing";
      emitToConversation(chat[1], { t: typingOnly ? "typing" : "chat" }, typingOnly ? actor : undefined).catch(() => {});
      return;
    }
    const message = MESSAGE_PATH.exec(req.path);
    // A moving location pushes its own event.
    if (message && !req.path.endsWith("/location")) {
      prisma.message
        .findUnique({ where: { id: message[1] }, select: { conversationId: true } })
        .then((m) => m && emitToConversation(m.conversationId, { t: "chat" }))
        .catch(() => {});
    }
  });
  next();
});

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
// Previews make the server fetch a page, so each account only gets so many.
const previewLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  keyGenerator: (req) => (req as AuthenticatedRequest).user!.userId,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: "Too many link previews. Try again shortly." },
});

const upload = multer({
  storage: multer.diskStorage({
    destination: TMP_DIR,
    filename: (_req, _file, cb) => cb(null, uuidv4()),
  }),
  limits: { fileSize: MAX_FILE_BYTES, files: 1 },
  // "application/octet-stream" is what an encrypted file looks like; only encrypted chats take it.
  fileFilter: (_req, file, cb) => cb(null, !!FILE_TYPES[file.mimetype] || file.mimetype === "application/octet-stream"),
}).single("file");
const cleanupTemp: import("express").RequestHandler = (req, res, next) => {
  res.on("close", () => {
    if (req.file) fs.rm(req.file.path, { force: true }, () => {});
  });
  next();
};

/** This month's AI suggested replies: used so far, the monthly limit, and when it starts over. */
router.get(
  "/ai-usage",
  handle(async (req) => aiUsage(req.user!.userId)),
);

/** Turns AI suggested replies on or off for the signed-in user. */
router.put(
  "/ai-replies",
  handle(async (req) => {
    if (typeof req.body?.enabled !== "boolean") throw fail(400, "enabled must be true or false");
    await prisma.user.update({ where: { id: req.user!.userId }, data: { aiRepliesEnabled: req.body.enabled } });
    return aiUsage(req.user!.userId);
  }),
);

/** Turns one of the other AI features (summaries, catch-up, search, recommendations) on or off. */
router.put(
  "/ai-features",
  handle(async (req) => {
    const { feature, enabled } = req.body ?? {};
    if (!isAiFeature(feature)) throw fail(400, "Unknown AI feature");
    if (typeof enabled !== "boolean") throw fail(400, "enabled must be true or false");
    await setAiFeature(req.user!.userId, feature, enabled);
    return aiUsage(req.user!.userId);
  }),
);

/**
 * Who is typing in each of my chats right now, for the inbox. Answered from memory; the database is only asked
 * when somebody is typing somewhere.
 */
router.get(
  "/typing",
  handle(async (req) => {
    const userId = req.user!.userId;
    if (!typing.size) return { typing: {} };
    const mine = await prisma.conversationMember.findMany({
      where: { userId, conversationId: { in: [...typing.keys()] } },
      select: { conversationId: true },
    });
    const out: Record<string, string[]> = {};
    for (const { conversationId } of mine) {
      const names = typingIn(conversationId, userId);
      if (names.length) out[conversationId] = names;
    }
    return { typing: out };
  }),
);

/** My conversations, newest activity first. A direct chat appears once something was said in it. */
router.get(
  "/",
  handle(async (req) => {
    const userId = req.user!.userId;
    await delivered(userId);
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
    await delivered(userId);
    const memberships = await prisma.conversationMember.findMany({
      where: { userId, ...notMuted() },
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

/** The card for a web link in a message; null when the page offers nothing to show. */
router.get(
  "/link-preview",
  previewLimiter,
  handle(async (req) => {
    const url = String(req.query.url ?? "").slice(0, 2000);
    if (!url) throw fail(400, "Which link?");
    return { preview: await linkPreview(url) };
  }),
);

/** The groups listed in a community, for the people who have joined it. */
router.get(
  "/community/:communityId",
  handle(async (req) => {
    const userId = req.user!.userId;
    const community = await joinedCommunity(req.params.communityId, userId);
    const rows = await prisma.conversation.findMany({
      where: { isGroup: true, communityId: community.id },
      orderBy: { lastMessageAt: "desc" },
      take: 50,
      // Who is in a group is for its members; everyone else sees only how many.
      select: {
        id: true,
        title: true,
        iconUrl: true,
        members: { where: { userId }, select: { id: true } },
        joinRequests: { where: { userId }, select: { id: true } },
        _count: { select: { members: true } },
      },
    });
    return {
      groups: rows.map((g) => ({
        id: g.id,
        title: g.title ?? "Group",
        iconUrl: g.iconUrl,
        memberCount: g._count.members,
        isMember: g.members.length > 0,
        requested: g.joinRequests.length > 0,
      })),
    };
  }),
);

/** Takes a group off a community's list. Only whoever runs the community; the group itself is untouched. */
router.delete(
  "/community/:communityId/:id",
  writeLimiter,
  handle(async (req) => {
    const community = await joinedCommunity(req.params.communityId, req.user!.userId);
    if (!community.runsIt)
      throw fail(403, "Only the community's admin can remove groups");
    const { count } = await prisma.conversation.updateMany({
      where: { id: req.params.id, communityId: community.id },
      data: { communityId: null },
    });
    if (count)
      await prisma.groupJoinRequest.deleteMany({
        where: { conversationId: req.params.id },
      });
    return { removed: true };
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
      select: { ...member, hideFromMutualList: true },
    });
    const byId = new Map(found.map((u) => [u.id, u]));
    return {
      people: ranked.flatMap((id) => {
        const user = byId.get(id);
        if (!user) return [];
        const { hideFromMutualList, ...shown } = user;
        const mutual =
          !hideFromMutualList && followingIds.has(id) && followerIds.has(id);
        const relation = mutual
          ? "Mutual"
          : followingIds.has(id)
            ? "Following"
            : followerIds.has(id)
              ? "Follows you"
              : null;
        return [{ ...withPresence(shown), relation }];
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
    if (await isBlocked(userId, other.id))
      throw fail(403, "You can't message this account");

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
    // A community's group can start empty: the community's members join it from there.
    const communityId = req.body?.communityId
      ? String(req.body.communityId)
      : null;
    if (communityId) {
      if (!(await joinedCommunity(communityId, userId)).runsIt)
        throw fail(403, "Only the community's admin can add groups to it");
    } else if (others.length < 2)
      throw fail(400, "Pick at least two people for a group");

    const ids = others.map((p) => p.id);
    await requireConnected(userId, ids);

    const title =
      typeof req.body?.title === "string"
        ? req.body.title.trim().slice(0, 80)
        : "";
    // Without a name it would be listed by its members' names.
    if (communityId && !title) throw fail(400, "Give the group a name first");
    const row = await prisma.conversation.create({
      data: {
        isGroup: true,
        title: title || null,
        communityId,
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

/** An encrypted chat takes only encrypted words, so an out-of-date app can't quietly send readable ones. */
function checkLength(content: string, encrypted: boolean) {
  if (encrypted && !isEncrypted(content)) throw fail(409, "This chat is encrypted. Please update the app to send messages here");
  const max = isEncrypted(content) ? MAX_ENCRYPTED_LENGTH : MAX_LENGTH;
  if (content.length > max) throw fail(400, `Messages can be up to ${MAX_LENGTH} characters`);
}

/** Changes the words of my own text message. */
router.patch(
  "/messages/:messageId",
  writeLimiter,
  handle(async (req) => {
    const content =
      typeof req.body?.content === "string" ? req.body.content.trim() : "";
    if (!content) throw fail(400, "Write a message first");
    const userId = req.user!.userId;
    const target = await prisma.message.findFirst({
      where: { id: req.params.messageId, senderId: userId },
      select: { conversation: { select: { id: true, encrypted: true } } },
    });
    checkLength(content, !!target && (await encryptedNow(target.conversation)));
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

    if (m.forwardCount >= MANY_FORWARDS && targets.length > 1) {
      throw fail(400, "A message forwarded many times can only go to one chat at a time");
    }

    // The server can't re-lock a message for other people's keys: the app sends those again itself.
    if (isEncrypted(m.content) || (await Promise.all(targets.map(encryptedNow))).some(Boolean)) {
      throw fail(409, "Please update the app to forward encrypted messages");
    }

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
        forwardCount: Math.min(m.forwardCount + 1, 100),
      });
    }
    return { forwarded: targets.length };
  }),
);

/** One message as it stands now: for a live location that has scrolled past the newest page. */
router.get(
  "/messages/:messageId",
  handle(async (req) => {
    const userId = req.user!.userId;
    const found = await visibleMessage(req.params.messageId, userId);
    const conversation = await membership(found.conversationId, userId);
    const m = await prisma.message.findUniqueOrThrow({ where: { id: found.id }, include: messageInclude });
    return { message: presentMessage(m, conversation.members.filter((x) => x.userId !== userId), userId) };
  }),
);

/**
 * The sender's phone moving a live location, over the socket or HTTP. The new spot is pushed straight to
 * everyone in the chat, so their apps don't have to ask for it.
 */
async function moveShare(userId: string, messageId: string, body: any) {
  const where = {
    id: messageId,
    senderId: userId,
    type: "LIVE_LOCATION" as const,
    isDeleted: false,
    liveUntil: { gt: new Date() },
    conversation: { members: { some: { userId } } },
  };
  const share = await prisma.message.findFirst({ where, select: { content: true, conversationId: true } });
  if (!share) throw fail(410, "Live location sharing has ended");
  // An encrypted share moves by replacing its locked words; the server never gets the spot.
  const moved = isEncrypted(share.content)
    ? { content: sealedSpot(body), speed: null }
    : { ...coordinates(body), speed: speedOf(body?.speed) };
  const at = new Date();
  const { count } = await prisma.message.updateMany({ where, data: { ...moved, locationUpdatedAt: at } });
  if (!count) throw fail(410, "Live location sharing has ended");
  emitToConversation(share.conversationId, { t: "loc", m: messageId, s: userId, ...moved, at }).catch(() => {});
}
onLocation(moveShare);

router.patch(
  "/messages/:messageId/location",
  handle(async (req) => {
    await moveShare(req.user!.userId, req.params.messageId, req.body);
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
    await delivered(userId);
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

/** Replies already worked out, by the message they answer: opening the same chat again must not ask the AI again. */
const replyCache = new Map<string, string[]>();
/** How far back from now the chat counts as "the current conversation". */
/** Past this many messages inside that stretch, no suggestions are offered. */
const MAX_CHAT_MESSAGES = Number(process.env.MAX_CHAT_MESSAGES) || 200;
const CHAT_CONTEXT_MINUTES = Number(process.env.CHAT_CONTEXT_MINUTES) || 30;

/**
 * Tap-to-send replies for the newest message of a one-to-one chat, written from this chat's last few messages only.
 * Empty unless the newest message is words from the other person; never for groups.
 */
router.get(
  "/:id/suggestions",
  handle(async (req) => {
    const userId = req.user!.userId;
    const member = await prisma.conversationMember.findUnique({
      where: { conversationId_userId: { conversationId: req.params.id, userId } },
      select: { conversation: { select: { id: true, isGroup: true, encrypted: true } } },
    });
    if (!member) throw fail(404, "Conversation not found");
    if (await encryptedNow(member.conversation)) return { messageId: null, replies: [] };
    if (member.conversation.isGroup) return { messageId: null, replies: [] };
    // The current conversation: the last CHAT_CONTEXT_MINUTES, counted back from now.
    const since = new Date(Date.now() - CHAT_CONTEXT_MINUTES * 60_000);
    // A conversation that has run past MAX_CHAT_MESSAGES in that stretch is in full flow: no suggestions.
    const inWindow = await prisma.message.count({
      where: { conversationId: req.params.id, isDeleted: false, createdAt: { gte: since } },
    });
    if (inWindow > MAX_CHAT_MESSAGES) return { messageId: null, replies: [] };
    const recent = await prisma.message.findMany({
      where: { conversationId: req.params.id, isDeleted: false, createdAt: { gte: since } },
      orderBy: { createdAt: "desc" },
      take: 12,
      select: { id: true, senderId: true, type: true, content: true },
    });
    const latest = recent[0];
    // Nothing said in that stretch (the newest message is older): the chat has gone quiet, so no suggestions.
    if (!latest) return { messageId: null, replies: [] };
    if (latest.senderId === userId || latest.type !== "TEXT" || !latest.content.trim()) {
      return { messageId: latest.id, replies: [] };
    }
    // Turned off in Settings: nothing is offered in the chat.
    const usage = await aiUsage(userId);
    if (!usage.enabled) return { messageId: latest.id, replies: [] };
    const cached = replyCache.get(latest.id);
    if (cached) return { messageId: latest.id, replies: cached };
    // Out of AI replies for the month: the app shows its basic ones.
    if (usage.used >= usage.limit) return { messageId: latest.id, replies: [], basic: true };
    const earlier = recent
      .slice(1)
      .reverse()
      .map((m) => `${m.senderId === userId ? "Me" : "Them"}: ${m.type === "TEXT" ? m.content : `[${m.type.toLowerCase()}]`}`);
    const replies = await suggestReplies(latest.content, earlier);
    if (replies.length) {
      chargeAiReply(userId).catch(() => {});
      if (replyCache.size > 500) replyCache.delete(replyCache.keys().next().value as string);
      replyCache.set(latest.id, replies);
    }
    return { messageId: latest.id, replies };
  }),
);

/**
 * "What did I miss?": one line about the last [count] messages from other people (the app passes the unread count it
 * had when the chat was opened). Nothing is returned for fewer than 8.
 */
router.get(
  "/:id/catchup",
  summaryLimiter,
  handle(async (req) => {
    if (!(await aiFeatureOn(req.user!.userId, "catchup"))) return { count: 0, summary: null };
    if (await encryptedNow(await membership(req.params.id, req.user!.userId))) return { count: 0, summary: null };
    return catchUp(req.params.id, req.user!.userId, Number(req.query.count) || 0);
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
    // A chat that already exists is closed by a block; groups carry on.
    const other = conversation.isGroup
      ? null
      : conversation.members.find((m) => m.userId !== userId);
    if (other && (await isBlocked(userId, other.userId)))
      throw fail(403, "You can't message this account");
    const content =
      typeof req.body?.content === "string" ? req.body.content.trim() : "";
    if (!content) throw fail(400, "Write a message first");
    checkLength(content, await encryptedNow(conversation));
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
    return post(conversation.id, userId, { content, replyToId, ...carried(req.body?.forwardCount) });
  }),
);

/** One photo, GIF, video or document per message, in the "file" field, with an optional caption in "content". */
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

    if (await encryptedNow(conversation)) {
      const content = String(req.body?.content ?? "");
      if (file.mimetype !== "application/octet-stream" || !isEncrypted(content)) {
        throw fail(409, "This chat is encrypted. Please update the app to send files here");
      }
      checkLength(content, true);
      // Stored as it came: its real name and type are inside the encrypted body.
      const filePath = `${uuidv4()}.bin`;
      const dest = path.join(CHAT_UPLOAD_DIR, filePath);
      await fs.promises.rename(file.path, dest).catch(() => fs.promises.copyFile(file.path, dest));
      try {
        return await post(conversation.id, userId, {
        ...carried(req.body?.forwardCount),
          type: "FILE",
          content,
          filePath,
          mimeType: "application/octet-stream",
          fileName: "encrypted",
          fileSize: file.size,
        });
      } catch (e) {
        removeFile(filePath);
        throw e;
      }
    }
    if (!FILE_TYPES[file.mimetype]) throw fail(400, "That type of file can't be sent");
    const caption = typeof req.body?.content === "string" ? req.body.content.trim() : "";
    if (caption) checkLength(caption, false);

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
        ...carried(req.body?.forwardCount),
        type,
        content: caption,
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
    const spot = (await encryptedNow(conversation)) ? { content: sealedSpot(req.body) } : coordinates(req.body);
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
      ...carried(req.body?.forwardCount),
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
    // No length means until it is turned back on.
    const hours = req.body?.hours == null ? null : Number(req.body.hours);
    if (hours !== null && !MUTE_HOURS.includes(hours))
      throw fail(400, "Choose how long to mute for");
    const mutedUntil =
      muted && hours !== null ? new Date(Date.now() + hours * 3_600_000) : null;
    const { count } = await prisma.conversationMember.updateMany({
      where: { conversationId: req.params.id, userId: req.user!.userId },
      data: { mutedAt: muted ? new Date() : null, mutedUntil },
    });
    if (!count) throw fail(404, "Conversation not found");
    return { muted };
  }),
);

/** Flags a group or a one-to-one chat for review. Reporting it again replaces the reason. */
router.post(
  "/:id/report",
  writeLimiter,
  handle(async (req) => {
    const userId = req.user!.userId;
    const reason = String(req.body?.reason ?? "").trim().slice(0, 200);
    if (!reason) throw fail(400, "Say what's wrong");
    const conversation = await membership(req.params.id, userId);
    const reportedUserId = conversation.isGroup
      ? null
      : (conversation.members.find((m) => m.userId !== userId)?.userId ?? null);
    const key = { conversationId: conversation.id, reporterId: userId };
    const filed = await prisma.conversationReport.upsert({
      where: { conversationId_reporterId: key },
      create: { ...key, reportedUserId, reason },
      update: { reason, status: "pending" },
    });
    const evidence = typeof req.body?.evidence === "string" ? req.body.evidence.slice(0, 8000) : null;
    screenChatReport(filed.id, conversation.id, reportedUserId, reason, conversation.encrypted ? evidence : null).catch(() => {});
    if (conversation.isGroup && req.body?.block === true) {
      const block = { conversationId: conversation.id, userId };
      await prisma.groupBlock.upsert({ where: { conversationId_userId: block }, create: block, update: {} });
    }
    if (CHILD_SAFETY.test(reason)) {
      await fileChildSafetyReport({
        reporterId: userId,
        targetType: "chat",
        targetId: conversation.id,
        reportedUserId,
        details: reason,
        evidence: typeof req.body?.evidence === "string" ? req.body.evidence : null,
      });
    }
    return { reported: true };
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
    await prisma.creatorRemovalVote.deleteMany({
      where: {
        conversationId: conversation.id,
        ...(req.user!.userId === conversation.createdById
          ? {}
          : { voterId: req.user!.userId }),
      },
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
      await settleCreatorVote(conversation.id, req.user!.userId);
    }
    return { left: true };
  }),
);

/** Lists a group in a community, or takes it off with no communityId. Only group admins can. */
router.put(
  "/:id/community",
  writeLimiter,
  handle(async (req) => {
    const userId = req.user!.userId;
    const conversation = await group(req.params.id, userId);
    const me = conversation.members.find((m) => m.userId === userId)!;
    if (!isAdmin(conversation, me))
      throw fail(403, "Only an admin can change the group's community");
    const communityId = req.body?.communityId
      ? String(req.body.communityId)
      : null;
    if (communityId) {
      // Without a name it would be listed by its members' names.
      if (!conversation.title) throw fail(400, "Give the group a name first");
      if (!(await joinedCommunity(communityId, userId)).runsIt)
        throw fail(403, "Only the community's admin can add groups to it");
    }
    await prisma.conversation.update({
      where: { id: conversation.id },
      data: { communityId },
    });
    if (communityId !== conversation.communityId)
      await prisma.groupJoinRequest.deleteMany({
        where: { conversationId: conversation.id },
      });
    return {
      conversation: await present(
        await membership(conversation.id, userId),
        userId,
      ),
    };
  }),
);

/** Asks to join a group listed in a community the user belongs to. An admin of the group answers. */
router.post(
  "/:id/join",
  writeLimiter,
  handle(async (req) => {
    const userId = req.user!.userId;
    const found = await prisma.conversation.findUnique({
      where: { id: req.params.id },
      select: {
        id: true,
        title: true,
        isGroup: true,
        createdById: true,
        communityId: true,
        members: { select: { userId: true, isAdmin: true } },
      },
    });
    // An unlisted group answers like a missing one.
    if (!found?.isGroup || !found.communityId)
      throw fail(404, "Conversation not found");
    await joinedCommunity(found.communityId, userId);
    // Asking to come back takes back an earlier block.
    await prisma.groupBlock.deleteMany({ where: { conversationId: found.id, userId } });
    if (found.members.some((m) => m.userId === userId))
      return { requested: false };
    const key = { conversationId: found.id, userId };
    const earlier = await prisma.groupJoinRequest.findUnique({
      where: { conversationId_userId: key },
    });
    if (!earlier) {
      await prisma.groupJoinRequest.create({ data: key });
      found.members
        .filter((m) => isAdmin(found, m))
        .forEach((m) =>
          notify({
            type: "group_join_request",
            actorId: userId,
            recipientId: m.userId,
            conversationId: found.id,
            sentence: `asked to join ${groupName(found.title)}`,
          }),
        );
    }
    return { requested: true };
  }),
);

/** Takes back the user's own request. */
router.delete(
  "/:id/join",
  writeLimiter,
  handle(async (req) => {
    await prisma.groupJoinRequest.deleteMany({
      where: { conversationId: req.params.id, userId: req.user!.userId },
    });
    return { requested: false };
  }),
);

/** The group, if [userId] is one of its admins. */
async function adminGroup(conversationId: string, userId: string) {
  const conversation = await group(conversationId, userId);
  const me = conversation.members.find((m) => m.userId === userId)!;
  if (!isAdmin(conversation, me))
    throw fail(403, "Only an admin can manage join requests");
  return conversation;
}

/** Who is waiting to be let in, longest first. */
router.get(
  "/:id/requests",
  handle(async (req) => {
    const conversation = await adminGroup(req.params.id, req.user!.userId);
    const rows = await prisma.groupJoinRequest.findMany({
      where: { conversationId: conversation.id, user: { isBanned: false } },
      orderBy: { createdAt: "asc" },
      take: 100,
      select: { user: { select: member } },
    });
    return { users: rows.map((r) => withPresence(r.user)) };
  }),
);

/** Lets someone who asked in, or turns them down. */
router.post(
  "/:id/requests/:userId",
  writeLimiter,
  handle(async (req) => {
    const adminId = req.user!.userId;
    const conversation = await adminGroup(req.params.id, adminId);
    if (typeof req.body?.approve !== "boolean")
      throw fail(400, "Say whether to let them in");
    const key = { conversationId: conversation.id, userId: req.params.userId };
    const asked = await prisma.groupJoinRequest.findUnique({
      where: { conversationId_userId: key },
    });
    // Already answered by another admin, or taken back: nothing left to do.
    if (asked) {
      const already = conversation.members.some((m) => m.userId === key.userId);
      if (req.body.approve && !already) {
        if (conversation.members.length >= MAX_MEMBERS)
          throw fail(400, "This group is full");
        await prisma.conversationMember.createMany({
          // What was said before they joined stays out of their history.
          data: [{ ...key, clearedAt: new Date() }],
          skipDuplicates: true,
        });
        notify({
          type: "group_join_approved",
          actorId: adminId,
          recipientId: key.userId,
          conversationId: conversation.id,
          sentence: `let you into ${groupName(conversation.title)}`,
        });
      }
      await prisma.groupJoinRequest.deleteMany({ where: key });
    }
    return {
      conversation: await present(
        await membership(conversation.id, adminId),
        adminId,
      ),
    };
  }),
);

/** Adds people to a group. Only admins can. */
router.post(
  "/:id/members",
  writeLimiter,
  handle(async (req) => {
    const userId = req.user!.userId;
    const list: unknown = req.body?.usernames;
    if (!Array.isArray(list)) throw fail(400, "Choose people to add");
    const conversation = await group(req.params.id, userId);
    const me = conversation.members.find((m) => m.userId === userId)!;
    if (!isAdmin(conversation, me))
      throw fail(403, "Only an admin can add members");

    const usernames = [
      ...new Set(list.map((u) => String(u).trim()).filter(Boolean)),
    ];
    if (!usernames.length) throw fail(400, "Choose people to add");
    if (usernames.length >= MAX_MEMBERS)
      throw fail(400, `A group can have up to ${MAX_MEMBERS} people`);
    const inGroup = new Set(conversation.members.map((m) => m.userId));
    const ids = (await findPeople(usernames))
      .map((p) => p.id)
      .filter((id) => !inGroup.has(id));
    const refused = new Set(
      (await prisma.groupBlock.findMany({ where: { conversationId: conversation.id, userId: { in: ids } }, select: { userId: true } })).map((b) => b.userId),
    );
    if (refused.size && refused.size === ids.length) throw fail(403, "They can't be added to this group");
    const wanted = ids.filter((id) => !refused.has(id));
    if (conversation.members.length + wanted.length > MAX_MEMBERS)
      throw fail(400, `A group can have up to ${MAX_MEMBERS} people`);

    if (wanted.length) {
      await requireConnected(userId, wanted);
      // What was said before they joined stays out of their history.
      const now = new Date();
      await prisma.conversationMember.createMany({
        data: wanted.map((id) => ({
          conversationId: conversation.id,
          userId: id,
          clearedAt: now,
        })),
        skipDuplicates: true,
      });
      await prisma.groupJoinRequest.deleteMany({
        where: { conversationId: conversation.id, userId: { in: wanted } },
      });
      wanted.forEach((id) =>
        notify({
          type: "group_added",
          actorId: userId,
          recipientId: id,
          conversationId: conversation.id,
        }),
      );
    }
    return {
      conversation: await present(
        await membership(conversation.id, userId),
        userId,
      ),
    };
  }),
);

/** Takes someone out of a group. Only admins can, and never the creator: that takes a vote. */
router.delete(
  "/:id/members/:userId",
  writeLimiter,
  handle(async (req) => {
    const userId = req.user!.userId;
    const conversation = await group(req.params.id, userId);
    const me = conversation.members.find((m) => m.userId === userId)!;
    if (!isAdmin(conversation, me))
      throw fail(403, "Only an admin can remove members");
    const target = conversation.members.find(
      (m) => m.userId === req.params.userId,
    );
    if (!target) throw fail(404, "That person isn't in this group");
    if (target.userId === userId) throw fail(400, "Leave the group instead");
    if (target.userId === conversation.createdById)
      throw fail(403, "The group's creator can only be removed by a vote");

    await prisma.conversationMember.delete({ where: { id: target.id } });
    await prisma.creatorRemovalVote.deleteMany({
      where: { conversationId: conversation.id, voterId: target.userId },
    });
    notify({
      type: "group_removed",
      actorId: userId,
      recipientId: target.userId,
      sentence: `removed you from ${groupName(conversation.title)}`,
    });
    await settleCreatorVote(conversation.id, userId);
    return {
      conversation: await present(
        await membership(conversation.id, userId),
        userId,
      ),
    };
  }),
);

/** Votes to remove the group's creator, or takes the vote back. Everyone but the creator has one. */
router.post(
  "/:id/creator-vote",
  writeLimiter,
  handle(async (req) => {
    const userId = req.user!.userId;
    if (typeof req.body?.remove !== "boolean")
      throw fail(400, "Say whether to vote for removal");
    const conversation = await group(req.params.id, userId);
    const vote = creatorVote(conversation, userId);
    if (!vote) throw fail(400, "The group's creator is no longer in it");
    if (userId === conversation.createdById)
      throw fail(403, "You can't vote on your own removal");

    const key = { conversationId: conversation.id, voterId: userId };
    if (req.body.remove) {
      await prisma.creatorRemovalVote.upsert({
        where: { conversationId_voterId: key },
        create: key,
        update: {},
      });
      // The first vote tells everyone there is one to take part in.
      if (vote.count === 0)
        conversation.members.forEach((m) =>
          notify({
            type: "group_vote",
            actorId: userId,
            recipientId: m.userId,
            conversationId: conversation.id,
            sentence: `started a vote to remove the creator of ${groupName(conversation.title)}`,
          }),
        );
      await settleCreatorVote(conversation.id, userId);
    } else {
      await prisma.creatorRemovalVote.deleteMany({ where: key });
    }
    return {
      conversation: await present(
        await membership(conversation.id, userId),
        userId,
      ),
    };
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

/** Makes a member an admin, or takes that back. Only admins can; the creator stays one unless voted out. */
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
