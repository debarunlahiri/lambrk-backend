import { isEncrypted } from "../../utils/e2ee";
import { prisma } from "../../config/prisma";

/**
 * What a notification is about: a few words, a picture where there is a public one, and where it happened.
 * Looked up when shown rather than copied into the row, so deleted things aren't quoted.
 */

export interface Context {
  preview: string | null;
  imageUrl: string | null;
  /** "Post", "LoopMix" or a group's name. */
  context: string | null;
}

interface About {
  id: string;
  postId?: string | null;
  commentId?: string | null;
  conversationId?: string | null;
  messageId?: string | null;
}

const clip = (text: string | null | undefined) =>
  String(text ?? "").replace(/\s+/g, " ").trim().slice(0, 200) || null;

/** A message in words; attachments are named, as their files open only for members. */
export function messageText(m: {
  type: string;
  content: string;
  fileName?: string | null;
}): string {
  const labels: Record<string, string> = {
    IMAGE: "Photo",
    GIF: "GIF",
    VIDEO: "Video",
    FILE: m.fileName || "Document",
    LOCATION: "Location",
    LIVE_LOCATION: "Live location",
  };
  if (isEncrypted(m.content)) return "Encrypted message";
  return labels[m.type] ?? m.content.slice(0, 500);
}

const ids = (values: (string | null | undefined)[]) => [
  ...new Set(values.filter((v): v is string => !!v)),
];

/** Keyed by notification id. [userId] only sees messages of chats they are still in. */
export async function contexts(
  rows: About[],
  userId: string,
): Promise<Map<string, Context>> {
  const member = { members: { some: { userId } } };
  const [posts, comments, chats, messages] = await Promise.all([
    prisma.post.findMany({
      where: { id: { in: ids(rows.map((r) => r.postId)) }, isDeleted: false },
      select: {
        id: true,
        caption: true,
        imageUrl: true,
        thumbnailUrl: true,
        mediaType: true,
        isLoopMix: true,
      },
    }),
    prisma.comment.findMany({
      where: { id: { in: ids(rows.map((r) => r.commentId)) }, isDeleted: false },
      select: { id: true, content: true },
    }),
    prisma.conversation.findMany({
      where: { id: { in: ids(rows.map((r) => r.conversationId)) }, ...member },
      select: { id: true, title: true, isGroup: true },
    }),
    prisma.message.findMany({
      where: {
        id: { in: ids(rows.map((r) => r.messageId)) },
        isDeleted: false,
        conversation: member,
      },
      select: { id: true, type: true, content: true, fileName: true },
    }),
  ]);
  const byId = <T extends { id: string }>(list: T[]) =>
    new Map(list.map((x) => [x.id, x]));
  const post = byId(posts);
  const comment = byId(comments);
  const chat = byId(chats);
  const message = byId(messages);

  return new Map(
    rows.map((r) => {
      const p = r.postId ? post.get(r.postId) : undefined;
      const c = r.commentId ? comment.get(r.commentId) : undefined;
      const m = r.messageId ? message.get(r.messageId) : undefined;
      const g = r.conversationId ? chat.get(r.conversationId) : undefined;
      return [
        r.id,
        {
          preview: clip(c ? c.content : m ? messageText(m) : p?.caption),
          imageUrl:
            p?.thumbnailUrl ??
            (p && p.mediaType !== "VIDEO" ? p.imageUrl : null) ??
            null,
          context: p
            ? p.isLoopMix
              ? "LoopMix"
              : "Post"
            : g?.isGroup
              ? (g.title ?? "Group")
              : null,
        },
      ];
    }),
  );
}

/** What a phone needs to draw a chat message: who said what, where, and their pictures. */
export async function chatData(
  messageId: string,
): Promise<Record<string, string>> {
  const m = await prisma.message.findUnique({
    where: { id: messageId },
    select: {
      id: true,
      type: true,
      content: true,
      fileName: true,
      createdAt: true,
      sender: {
        select: { username: true, displayName: true, avatarUrl: true },
      },
      conversation: {
        select: { id: true, isGroup: true, title: true, iconUrl: true },
      },
    },
  });
  if (!m) return {};
  return {
    messageId: m.id,
    conversationId: m.conversation.id,
    senderName: m.sender.displayName || m.sender.username,
    senderUsername: m.sender.username,
    senderAvatar: m.sender.avatarUrl ?? "",
    text: messageText(m),
    sentAt: String(m.createdAt.getTime()),
    isGroup: m.conversation.isGroup ? "true" : "",
    groupTitle: m.conversation.isGroup ? (m.conversation.title ?? "Group") : "",
    groupIcon: m.conversation.iconUrl ?? "",
  };
}
