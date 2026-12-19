import { prisma } from "../config/prisma";

/** An end-to-end encrypted message body. The server stores it and hands it on; only members' phones can read it. */
export const ENCRYPTED_PREFIX = "e2ee1:";

/** Room for the text, plus one wrapped key for each of a group's members. */
export const MAX_ENCRYPTED_LENGTH = 30_000;

export const isEncrypted = (content?: string | null): boolean => !!content && content.startsWith(ENCRYPTED_PREFIX);

/**
 * Whether a chat is encrypted right now. Encryption is on unless someone turned it off, but it can only
 * start once every member has a key (their app makes one the first time they open the updated version).
 */
export async function encryptedNow(conversation: { id: string; encrypted: boolean }): Promise<boolean> {
  if (!conversation.encrypted) return false;
  const without = await prisma.conversationMember.count({
    where: { conversationId: conversation.id, user: { chatKey: null } },
  });
  return without === 0;
}
