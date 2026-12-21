import * as presentersRepo from '../repositories/presentersRepository';
import { isEncrypted, encryptedNow } from '../../../utils/e2ee';
import { withPresence } from '../../../utils/presence';

import { REACTIONS } from '../constants';

/** One line for the inbox. */
export function preview(m: any): string {
  if (m.isDeleted) return 'Message deleted';
  if (isEncrypted(m.content)) return 'Encrypted message';
  switch (m.type) {
    case 'IMAGE':
      return 'Photo';
    case 'GIF':
      return 'GIF';
    case 'VIDEO':
      return 'Video';
    case 'FILE':
      return m.fileName || 'Document';
    case 'LOCATION':
      return 'Location';
    case 'LIVE_LOCATION':
      return 'Live location';
    default:
      // Shared posts and profiles are sent as their link.
      if (/https:\/\/lambrk\.com\/post\//.test(m.content)) return 'Shared a post';
      if (/https:\/\/lambrk\.com\/user\//.test(m.content)) return 'Shared a profile';
      return m.content;
  }
}

export const isAdmin = (
  conversation: { isGroup: boolean; createdById: string },
  m: { userId: string; isAdmin: boolean },
) => conversation.isGroup && (m.isAdmin || m.userId === conversation.createdById);

/**
 * Where a vote to remove the creator stands, or null when there's no creator left in the group to
 * vote on. It passes with more than half of everyone else, and never on a single person's say.
 */
export function creatorVote(
  conversation: {
    isGroup: boolean;
    createdById: string;
    members: { userId: string }[];
    removalVotes: { voterId: string }[];
  },
  viewerId: string,
) {
  const { createdById, members, removalVotes } = conversation;
  if (!conversation.isGroup || !members.some((m) => m.userId === createdById)) return null;
  const voters = members.filter((m) => m.userId !== createdById);
  // Votes of people who have since gone don't count.
  const cast = removalVotes.filter((v) => voters.some((m) => m.userId === v.voterId));
  return {
    count: cast.length,
    needed: Math.max(2, Math.floor(voters.length / 2) + 1),
    mine: cast.some((v) => v.voterId === viewerId),
  };
}

/** A timed mute stops counting when its time is up; nothing has to clear it. */
export const isMuted = (m: { mutedAt: Date | null; mutedUntil: Date | null }) =>
  !!m.mutedAt && (!m.mutedUntil || m.mutedUntil > new Date());

/** The same test, for queries: memberships that should still be told about messages. */

/** A member as the app sees them. */
export const presentMember = (conversation: any, m: any) => ({
  ...withPresence(m.user),
  isAdmin: isAdmin(conversation, m),
  // For each message's "Seen" and "Received".
  lastReadAt: m.lastReadAt,
  lastDeliveredAt: m.lastDeliveredAt,
});

/** Shape sent to the app: members, the last message and how many messages the viewer hasn't read. */
export async function present(row: any, viewerId: string) {
  const mine = row.members.find((m: any) => m.userId === viewerId);
  // Messages the viewer cleared are gone for them.
  const last =
    row.messages[0] && (!mine.clearedAt || row.messages[0].createdAt > mine.clearedAt) ? row.messages[0] : null;
  const unreadCount = await presentersRepo.countMessages(row.id, viewerId, mine.lastReadAt);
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
    lastSealed:
      last && !last.isDeleted && isEncrypted(last.content) ? { content: last.content, senderId: last.senderId } : null,
    lastMessageMine: !!last && last.senderId === viewerId,
    lastMessageAt: row.lastMessageAt,
    unreadCount,
    muted: isMuted(mine),
    mutedUntil: isMuted(mine) ? mine.mutedUntil : null,
  };
}

/** A message as the app sees it. [others] are the other members, for "Seen". */
export function presentMessage(m: any, others: { lastReadAt: Date }[], viewerId: string) {
  const gone = m.isDeleted;
  return {
    id: m.id,
    conversationId: m.conversationId,
    sender: m.sender,
    type: gone ? 'TEXT' : m.type,
    content: gone ? '' : m.content,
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
    locationAge:
      !gone && m.locationUpdatedAt
        ? Math.max(0, Math.round((Date.now() - m.locationUpdatedAt.getTime()) / 1000))
        : null,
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
            type: m.replyTo.isDeleted ? 'TEXT' : m.replyTo.type,
            // Pictures are shown in the quote; the same members-only address as the original.
            imageUrl:
              !m.replyTo.isDeleted && (m.replyTo.type === 'IMAGE' || m.replyTo.type === 'GIF')
                ? `/api/conversations/files/${m.replyTo.id}`
                : null,
          }
        : null,
    reactions: gone
      ? []
      : REACTIONS.map((emoji) => {
          const these = (m.reactions ?? []).filter((r: any) => r.emoji === emoji);
          return {
            emoji,
            count: these.length,
            mine: these.some((r: any) => r.userId === viewerId),
          };
        }).filter((r) => r.count > 0),
    isRead: others.length > 0 && others.every((o) => o.lastReadAt >= m.createdAt),
    createdAt: m.createdAt,
  };
}

/** Records that everything sent to [userId] so far is now on their device. */
export const delivered = (userId: string) => presentersRepo.updateManyConversationMembers(userId);
