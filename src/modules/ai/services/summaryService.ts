import * as summaryRepo from '../repositories/summaryRepository';

import { canSee } from '../../../utils/privacy';
import { aiConfigured, aiText } from './aiProvider';

const remembered = new Map<string, string>();

const remember = (key: string, value: string) => {
  if (remembered.size > 1000) remembered.delete(remembered.keys().next().value as string);
  remembered.set(key, value);
};

const POST_SYSTEM =
  'Summarize the post in ONE short line of at most 25 words, in the same language as the post. Say what it is about ' +
  'and its main point or ask. No preamble, no quotation marks, no hashtags.';

/** At least this much text before a summary is worth showing. */
export const MIN_POST_CHARS = 280;

export async function summarizePost(
  postId: string,
  viewerId: string,
): Promise<{ summary: string | null; tooShort?: boolean }> {
  const post = await summaryRepo.findFirstPost(postId);
  if (!post || !(await canSee(post.userId, viewerId)))
    throw Object.assign(new Error('Post not found'), { status: 404 });
  const text = (post.caption ?? '').trim();
  if (text.length < MIN_POST_CHARS) return { summary: null, tooShort: true };
  const key = `post:${postId}:${post.updatedAt.getTime()}`;
  const hit = remembered.get(key);
  if (hit) return { summary: hit };
  if (!aiConfigured()) return { summary: null };
  const out = (
    await aiText({
      system: POST_SYSTEM,
      parts: [{ text: text.slice(0, 6000) }],
      maxTokens: 90,
      temperature: 0.2,
      timeoutMs: 10000,
    })
  )
    ?.trim()
    .replace(/^["“]|["”]$/g, '');
  if (!out) return { summary: null };
  remember(key, out);
  return { summary: out.slice(0, 220) };
}

const CHAT_SYSTEM =
  "You catch someone up on a chat they were away from. You get the messages they missed, oldest first, as 'Name: text'. " +
  "Write ONE line of at most 30 words that begins with the count and the word 'unread', like " +
  "'12 unread: plans for Saturday, venue still open'. Then the main topics, decisions and questions asked of them. " +
  'Use the language most of the chat is in. No quotation marks, no names unless they matter.';

/** The newest [count] messages from other people, boiled down to one line. */
export async function catchUp(
  conversationId: string,
  userId: string,
  count: number,
): Promise<{ count: number; summary: string | null }> {
  const member = await summaryRepo.findConversationMember(conversationId, userId);
  if (!member) throw Object.assign(new Error('Conversation not found'), { status: 404 });
  const n = Math.max(0, Math.min(Math.floor(count), 200));
  if (n < 8) return { count: n, summary: null };
  const messages = await summaryRepo.listMessages(conversationId, userId, member.clearedAt, n);
  if (messages.length < 8) return { count: messages.length, summary: null };
  const key = `chat:${conversationId}:${userId}:${messages[0].id}:${messages.length}`;
  const hit = remembered.get(key);
  if (hit) return { count: messages.length, summary: hit };
  if (!aiConfigured()) return { count: messages.length, summary: null };
  const transcript = messages
    .reverse()
    .map(
      (m) =>
        `${m.sender.displayName || m.sender.username}: ${m.type === 'TEXT' ? m.content.slice(0, 300) : `[${m.type.toLowerCase()}]`}`,
    )
    .join('\n')
    .slice(-9000);
  const out = (
    await aiText({
      system: CHAT_SYSTEM,
      parts: [{ text: `Unread count: ${messages.length}\n\n${transcript}` }],
      maxTokens: 100,
      temperature: 0.2,
      timeoutMs: 12000,
    })
  )
    ?.trim()
    .replace(/^["“]|["”]$/g, '');
  if (!out) return { count: messages.length, summary: null };
  remember(key, out);
  return { count: messages.length, summary: out.slice(0, 260) };
}
