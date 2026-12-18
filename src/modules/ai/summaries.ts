import { aiFeatureOn } from "./replyQuota";
import { Router, Request, Response } from "express";
import rateLimit from "express-rate-limit";
import { prisma } from "../../config/prisma";
import { apiError } from "../../utils/apiError";
import { canSee } from "../../utils/privacy";
import { authenticate, AuthenticatedRequest } from "../../middleware/authenticate";
import { aiConfigured, aiText } from "./provider";

/** One-line summaries of long posts and of what was missed in a chat. Asked for by tapping, then remembered. */

/** People ask for these by tapping, so a modest hourly allowance each is plenty. */
export const summaryLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req as AuthenticatedRequest).user?.userId ?? "anonymous",
  message: { success: false, error: "You have asked for a lot of summaries. Try again later." },
  validate: false,
});

const remembered = new Map<string, string>();
const remember = (key: string, value: string) => {
  if (remembered.size > 1000) remembered.delete(remembered.keys().next().value as string);
  remembered.set(key, value);
};

const POST_SYSTEM =
  "Summarize the post in ONE short line of at most 25 words, in the same language as the post. Say what it is about " +
  "and its main point or ask. No preamble, no quotation marks, no hashtags.";

/** At least this much text before a summary is worth showing. */
export const MIN_POST_CHARS = 280;

export async function summarizePost(postId: string, viewerId: string): Promise<{ summary: string | null; tooShort?: boolean }> {
  const post = await prisma.post.findFirst({
    where: { id: postId, isDeleted: false },
    select: { userId: true, caption: true, altText: true, updatedAt: true },
  });
  if (!post || !(await canSee(post.userId, viewerId))) throw Object.assign(new Error("Post not found"), { status: 404 });
  const text = (post.caption ?? "").trim();
  if (text.length < MIN_POST_CHARS) return { summary: null, tooShort: true };
  const key = `post:${postId}:${post.updatedAt.getTime()}`;
  const hit = remembered.get(key);
  if (hit) return { summary: hit };
  if (!aiConfigured()) return { summary: null };
  const out = (await aiText({ system: POST_SYSTEM, parts: [{ text: text.slice(0, 6000) }], maxTokens: 90, temperature: 0.2, timeoutMs: 10000 }))
    ?.trim()
    .replace(/^["“]|["”]$/g, "");
  if (!out) return { summary: null };
  remember(key, out);
  return { summary: out.slice(0, 220) };
}

const CHAT_SYSTEM =
  "You catch someone up on a chat they were away from. You get the messages they missed, oldest first, as 'Name: text'. " +
  "Write ONE line of at most 30 words that begins with the count and the word 'unread', like " +
  "'12 unread: plans for Saturday, venue still open'. Then the main topics, decisions and questions asked of them. " +
  "Use the language most of the chat is in. No quotation marks, no names unless they matter.";

/** The newest [count] messages from other people, boiled down to one line. */
export async function catchUp(conversationId: string, userId: string, count: number): Promise<{ count: number; summary: string | null }> {
  const member = await prisma.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId, userId } },
    select: { clearedAt: true },
  });
  if (!member) throw Object.assign(new Error("Conversation not found"), { status: 404 });
  const n = Math.max(0, Math.min(Math.floor(count), 200));
  if (n < 8) return { count: n, summary: null };
  const messages = await prisma.message.findMany({
    where: {
      conversationId,
      senderId: { not: userId },
      isDeleted: false,
      ...(member.clearedAt ? { createdAt: { gt: member.clearedAt } } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: n,
    select: { id: true, type: true, content: true, sender: { select: { displayName: true, username: true } } },
  });
  if (messages.length < 8) return { count: messages.length, summary: null };
  const key = `chat:${conversationId}:${userId}:${messages[0].id}:${messages.length}`;
  const hit = remembered.get(key);
  if (hit) return { count: messages.length, summary: hit };
  if (!aiConfigured()) return { count: messages.length, summary: null };
  const transcript = messages
    .reverse()
    .map((m) => `${m.sender.displayName || m.sender.username}: ${m.type === "TEXT" ? m.content.slice(0, 300) : `[${m.type.toLowerCase()}]`}`)
    .join("\n")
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
    .replace(/^["“]|["”]$/g, "");
  if (!out) return { count: messages.length, summary: null };
  remember(key, out);
  return { count: messages.length, summary: out.slice(0, 260) };
}

const router = Router();

router.get("/posts/:id/summary", authenticate, summaryLimiter, async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthenticatedRequest).user!.userId;
    const data = (await aiFeatureOn(userId, "summaries"))
      ? await summarizePost(req.params.id, userId)
      : { summary: null };
    res.json({ success: true, data });
  } catch (e: any) {
    const err = apiError(e);
    res.status(err.status).json({ success: false, error: err.message });
  }
});

export default router;
