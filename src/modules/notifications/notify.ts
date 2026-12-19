import { prisma } from "../../config/prisma";
import { getMessaging } from "firebase-admin/messaging";
import { getFirebaseAdmin } from "../auth/config/firebase";
import { chatData, contexts } from "./context";
import { isSilenced } from "../../utils/privacy";
import { emitToUser } from "../../realtime/socket";

/**
 * Everything that tells someone "this happened": a row for the notifications screen and a push to their phone.
 * Callers never wait on it or fail because of it.
 */

export type NotificationType =
  | "post_comment"
  | "comment_reply"
  | "post_like"
  | "comment_like"
  | "post_mention"
  | "comment_mention"
  | "user_follow"
  | "group_added"
  | "group_renamed"
  | "group_icon"
  | "group_admin"
  | "group_admin_removed"
  | "group_removed"
  | "group_vote"
  | "group_mention"
  | "group_join_request"
  | "group_join_approved"
  | "follow_request"
  | "follow_approved";

const SENTENCE: Record<NotificationType, string> = {
  post_comment: "commented on your post",
  comment_reply: "replied to your comment",
  post_like: "liked your post",
  comment_like: "liked your comment",
  post_mention: "mentioned you in a post",
  comment_mention: "mentioned you in a comment",
  user_follow: "started following you",
  group_added: "added you to a group",
  group_renamed: "renamed a group",
  group_icon: "changed a group's icon",
  group_admin: "made you an admin",
  group_admin_removed: "removed you as an admin",
  group_removed: "removed you from a group",
  group_vote: "started a vote to remove a group's creator",
  group_mention: "mentioned you in a group",
  group_join_request: "asked to join your group",
  group_join_approved: "let you into a group",
  follow_request: "asked to follow you",
  follow_approved: "accepted your follow request",
};

/** Likes and follows can be toggled: they update the earlier row instead of piling up. */
const ONCE: NotificationType[] = ["post_like", "comment_like", "user_follow"];

interface Notice {
  type: NotificationType;
  actorId: string;
  recipientId: string;
  postId?: string | null;
  commentId?: string | null;
  conversationId?: string | null;
  messageId?: string | null;
  /** Says what happened more precisely than the type's usual sentence; follows the actor's name. */
  sentence?: string;
}

export function notify(notice: Notice): void {
  create(notice).catch((e) => console.error("Notification failed:", e));
}

async function create({
  type,
  actorId,
  recipientId,
  postId = null,
  commentId = null,
  conversationId = null,
  messageId = null,
  sentence,
}: Notice) {
  if (actorId === recipientId) return;
  if (await isSilenced(recipientId, actorId)) return;
  const actor = await prisma.user.findUnique({
    where: { id: actorId },
    select: { username: true, displayName: true, avatarUrl: true },
  });
  if (!actor) return;
  const content = `${actor.username} ${sentence ?? SENTENCE[type]}`;

  if (ONCE.includes(type)) {
    const earlier = await prisma.notification.findFirst({
      where: {
        userId: recipientId,
        type,
        actorUsername: actor.username,
        postId,
        commentId,
      },
      select: { id: true, createdAt: true },
    });
    if (earlier) {
      // Liking, unliking and liking again must not buzz the phone each time.
      if (Date.now() - earlier.createdAt.getTime() < 24 * 60 * 60 * 1000)
        return;
      await prisma.notification.delete({ where: { id: earlier.id } });
    }
  }

  const row = await prisma.notification.create({
    data: {
      userId: recipientId,
      type,
      content,
      postId,
      commentId,
      conversationId,
      messageId,
      actorUsername: actor.username,
      isRead: false,
    },
  });
  emitToUser(recipientId, { t: "notif" });
  const about = (await contexts([row], recipientId)).get(row.id);
  await push(recipientId, {
    ...(messageId ? await chatData(messageId) : {}),
    notificationId: row.id,
    commentId: commentId ?? "",
    actorName: actor.displayName || actor.username,
    actorUsername: actor.username,
    actorAvatar: actor.avatarUrl ?? "",
    preview: about?.preview ?? "",
    image: about?.imageUrl ?? "",
    context: about?.context ?? "",
    type,
    title: "Lambrk",
    body: content,
    postId: postId ?? "",
    conversationId: conversationId ?? "",
    username: type === "user_follow" ? actor.username : "",
  });
}

/** The names written as @username in [text]. */
export function mentionedNames(text: string | null | undefined): string[] {
  return [
    ...new Set(
      [
        ...String(text ?? "").matchAll(
          /(?<![A-Za-z0-9_])@([A-Za-z0-9_]{3,30})/g,
        ),
      ].map((m) => m[1]),
    ),
  ];
}

/** Tells the people named with @username in [text]. */
export function notifyMentions(
  text: string | null | undefined,
  notice: Omit<Notice, "recipientId">,
  except: string[] = [],
): void {
  const names = mentionedNames(text).slice(0, 10);
  if (!names.length) return;
  prisma.user
    .findMany({
      where: { username: { in: names, mode: "insensitive" }, isBanned: false },
      select: { id: true },
    })
    .then((people) =>
      people
        .filter((p) => !except.includes(p.id))
        .forEach((p) => notify({ ...notice, recipientId: p.id })),
    )
    .catch((e) => console.error("Mention notification failed:", e));
}

/**
 * Sends to every phone signed in as [userId]. The message is data only: the app draws the notification, after
 * checking that this account is still the one signed in.
 */
export async function push(
  userId: string,
  data: Record<string, string>,
): Promise<void> {
  try {
    const devices = await prisma.deviceToken.findMany({
      where: { userId },
      select: { token: true },
    });
    if (!devices.length) return;
    const tokens = devices.map((d) => d.token);
    const result = await getMessaging(getFirebaseAdmin())
      .sendEachForMulticast({
        tokens,
        data: { ...data, userId },
        android: { priority: "high" },
      });
    const dead = tokens.filter((_, i) => {
      const code = result.responses[i].error?.code;
      return (
        code === "messaging/registration-token-not-registered" ||
        code === "messaging/invalid-registration-token"
      );
    });
    if (dead.length)
      await prisma.deviceToken.deleteMany({ where: { token: { in: dead } } });
  } catch (e: any) {
    console.error("Push failed:", e?.message || e);
  }
}
