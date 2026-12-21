/**
 * Who is typing, kept in memory (the API is a single process): conversation id -> user id -> when and who.
 * The app repeats the call every couple of seconds while typing, so an entry that isn't renewed expires.
 */
const TYPING_MS = 6_000;

export const typing = new Map<string, Map<string, { username: string; at: number }>>();

export function setTyping(conversationId: string, userId: string, username: string | null) {
  const room = typing.get(conversationId) ?? new Map();
  if (username) room.set(userId, { username, at: Date.now() });
  else room.delete(userId);
  if (room.size) typing.set(conversationId, room);
  else typing.delete(conversationId);
}

export function typingIn(conversationId: string, viewerId: string): string[] {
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
