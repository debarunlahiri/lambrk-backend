import fs from "fs";
import path from "path";
import sharp from "sharp";
import { prisma } from "../../config/prisma";
import { UPLOAD_DIR } from "../../config/storage";
import { aiConfigured, aiJson, AiPart } from "./provider";

/**
 * Looks at new posts, comments, story captions and chat reports, and at chat messages for spam, and puts anything
 * suspicious in a queue (ModerationFlag) for an admin, with the reason. Nothing is hidden or removed automatically.
 *
 * Two layers: plain rules (scam wording, link shorteners, the same text again and again), which cost nothing and run
 * on everything; and the AI, which reads the text (and the picture) for hate, harassment, nudity, violence and the like.
 */
export type TargetType = "post" | "comment" | "story" | "message" | "chat_report" | "user";

export interface Item {
  type: TargetType;
  id: string;
  /** The author, or the person reported. */
  userId: string | null;
  text?: string | null;
  /** A file under /uploads, to be looked at by the AI. */
  imageUrl?: string | null;
  /** Someone reported it: always queued, with their reason. */
  reportReason?: string | null;
  /** Chat messages only get the rules (the AI is not run on every message). */
  rulesOnly?: boolean;
  conversationId?: string;
}

const SCAM = [
  /\b(free|win|won|claim|winner)\b.{0,30}\b(iphone|gift ?card|prize|cash|crypto|bitcoin|laptop)\b/i,
  /\bgive-?away\b/i,
  /\bdouble your (money|btc|bitcoin|crypto|investment)\b/i,
  /\bguaranteed (profit|returns?|income)\b/i,
  /\b(dm|whatsapp|telegram|message) me\b.{0,30}\b(to earn|to claim|to win|invest)/i,
  /\bearn\s*(rs\.?|₹|\$|usd)?\s*\d[\d,]*.{0,25}\b(per|a|every) (day|hour|week)\b/i,
  /\b(send|share|give).{0,20}\b(otp|password|cvv|pin|seed phrase)\b/i,
  /\bkyc\b.{0,30}\b(update|expire|expired|block|blocked|suspend)/i,
  /\bwork from home\b.{0,50}\b(earn|income|salary)\b/i,
  /\b(click|tap) (the )?link\b.{0,30}\b(claim|verify|reward|win)\b/i,
];
const SHORTENER = /https?:\/\/(bit\.ly|tinyurl\.com|goo\.gl|cutt\.ly|rb\.gy|is\.gd|shorturl\.at|ow\.ly|t\.ly)\//i;
const RISKY_LINK = /https?:\/\/[^\s/]+\.(xyz|top|click|gq|tk|ml|cf|ga|icu|buzz|rest|monster|cyou)(\/|\s|$)/i;
const LINK = /https?:\/\/[^\s<>"]+/gi;

const HOUR = 60 * 60 * 1000;
const norm = (t: string) => t.toLowerCase().replace(/\s+/g, " ").trim();

interface Verdict {
  categories: Set<string>;
  severity: "low" | "medium" | "high";
  reasons: string[];
  source: Set<string>;
}

const rank = { low: 1, medium: 2, high: 3 } as const;
const raise = (v: Verdict, s: keyof typeof rank) => {
  if (rank[s] > rank[v.severity]) v.severity = s;
};

/** The free checks. [repeats] counts what this person has already sent that looks the same in the last hour. */
async function rules(item: Item, v: Verdict) {
  const text = item.text ?? "";
  if (!text.trim()) return;
  if (SCAM.some((r) => r.test(text))) {
    v.categories.add("scam");
    v.reasons.push("Wording typical of scams or fake giveaways");
    raise(v, "medium");
  }
  if (SHORTENER.test(text) || RISKY_LINK.test(text)) {
    v.categories.add("scam");
    v.reasons.push("Link shortener or an address on a domain often used for scams");
    raise(v, "low");
  }
  const links = text.match(LINK) ?? [];
  if (links.length >= 4) {
    v.categories.add("spam");
    v.reasons.push(`${links.length} links in one message`);
    raise(v, "low");
  }
  if (!item.userId || text.trim().length < 8) return;

  // The same words, or the same link, again and again within the hour.
  const since = new Date(Date.now() - HOUR);
  const me = item.userId;
  const [comments, posts, messages] = await Promise.all([
    prisma.comment.findMany({ where: { userId: me, createdAt: { gte: since }, isDeleted: false }, select: { content: true }, take: 60 }),
    prisma.post.findMany({ where: { userId: me, createdAt: { gte: since }, isDeleted: false }, select: { caption: true }, take: 60 }),
    prisma.message.findMany({
      where: { senderId: me, createdAt: { gte: since }, type: "TEXT", isDeleted: false },
      select: { content: true, conversationId: true },
      take: 200,
    }),
  ]);
  const mine = norm(text);
  const same = (t?: string | null) => !!t && norm(t) === mine;
  const sameCount = comments.filter((c) => same(c.content)).length + posts.filter((p) => same(p.caption)).length;
  const chats = new Set(messages.filter((m) => same(m.content)).map((m) => m.conversationId));
  if (item.conversationId) chats.add(item.conversationId);
  if (sameCount >= 3 || chats.size >= 3) {
    v.categories.add("repeated");
    v.categories.add("spam");
    v.reasons.push(
      chats.size >= 3
        ? `The same message sent to ${chats.size} different chats in the last hour`
        : `The same text posted ${sameCount + 1} times in the last hour`,
    );
    raise(v, "medium");
  }
  for (const link of new Set(links)) {
    const n =
      comments.filter((c) => c.content.includes(link)).length +
      posts.filter((p) => p.caption?.includes(link)).length +
      messages.filter((m) => m.content.includes(link)).length;
    if (n >= 3) {
      v.categories.add("spam");
      v.reasons.push(`The same link posted ${n + 1} times in the last hour`);
      raise(v, "medium");
      break;
    }
  }
}

const INSTRUCTION =
  "You are a content-safety reviewer for a social app. You are given a piece of user content (text in any language, " +
  "and sometimes a picture) and, if a person reported it, their reason. Decide whether a human moderator should look " +
  "at it. Categories: hate (attacks on a group for who they are), harassment (targeting a person, threats, bullying), " +
  "nudity (nudity in a picture), sexual (sexual text or explicit content), violence (graphic violence, threats of it), " +
  "self_harm, spam, scam (fraud, fake giveaways, phishing, asking for money or codes), other. Flag only what clearly " +
  "fits; swearing, jokes, strong opinions, art and news are not violations. A report alone is not proof. " +
  "Answer with flagged, the categories, a severity (low, medium or high) and one short sentence in English telling " +
  "the moderator what is wrong.";

async function pictureOf(imageUrl?: string | null): Promise<AiPart | null> {
  if (!imageUrl?.startsWith("/uploads/")) return null;
  try {
    const file = path.join(UPLOAD_DIR, imageUrl.replace("/uploads/", ""));
    if (!fs.existsSync(file)) return null;
    const data = await sharp(file, { animated: false }).resize(768, 768, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 70 }).toBuffer();
    return { image: { mime: "image/jpeg", data } };
  } catch {
    return null;
  }
}

async function ask(item: Item, v: Verdict) {
  if (!aiConfigured()) return;
  const text = (item.text ?? "").trim();
  const picture = await pictureOf(item.imageUrl);
  if (text.length < 4 && !picture && !item.reportReason) return;
  const parts: AiPart[] = [
    { text: `Content type: ${item.type.replace("_", " ")}\n${item.reportReason ? `Reported for: ${item.reportReason}\n` : ""}Content:\n${text.slice(0, 1500) || "(no text)"}` },
  ];
  if (picture) parts.push(picture);
  const out = await aiJson<{ flagged: boolean; categories: string[]; severity: "low" | "medium" | "high"; reason: string }>({
    system: INSTRUCTION,
    parts,
    schema: {
      type: "object",
      properties: {
        flagged: { type: "boolean" },
        categories: { type: "array", items: { type: "string" } },
        severity: { type: "string", enum: ["low", "medium", "high"] },
        reason: { type: "string" },
      },
      required: ["flagged", "categories", "severity", "reason"],
    },
    temperature: 0,
    maxTokens: 200,
    timeoutMs: 12000,
  });
  if (!out?.flagged) {
    if (item.reportReason) v.reasons.push("The automatic check found no clear violation");
    return;
  }
  out.categories?.forEach((c) => typeof c === "string" && v.categories.add(c.toLowerCase().slice(0, 20)));
  if (out.reason) v.reasons.push(String(out.reason).slice(0, 300));
  if (out.severity in rank) raise(v, out.severity);
  v.source.add("ai");
}

async function check(item: Item) {
  const v: Verdict = { categories: new Set(), severity: "low", reasons: [], source: new Set() };
  await rules(item, v);
  if (v.categories.size) v.source.add("rules");
  if (!item.rulesOnly) await ask(item, v);

  const reported = !!item.reportReason;
  if (!v.categories.size && !reported) return;
  if (reported) {
    v.source.add("report");
    v.reasons.unshift(`Reported by a user: ${item.reportReason!.slice(0, 200)}`);
    if (!v.categories.size) v.categories.add("other");
  }
  const data = {
    userId: item.userId,
    categories: [...v.categories],
    severity: v.severity,
    reason: v.reasons.join(". ").slice(0, 900),
    source: [...v.source].join("+"),
    excerpt: item.text?.trim().slice(0, 500) || null,
    mediaUrl: item.imageUrl ?? null,
  };
  await prisma.moderationFlag.upsert({
    where: { targetType_targetId: { targetType: item.type, targetId: item.id } },
    create: { targetType: item.type, targetId: item.id, ...data },
    // A flag an admin has already settled is reopened only by a new report.
    update: reported ? { ...data, status: "open", reviewedAt: null, reviewedBy: null } : { ...data },
  });
}

/** Fire and forget: never slows or fails the request that created the content. */
export function screen(item: Item) {
  check(item).catch((e) => console.error("Moderation check failed:", e?.message || e));
}

/** A reported chat: the reason, plus what the reported person (or, in a group, everyone) said last. */
export async function screenChatReport(
  reportId: string,
  conversationId: string,
  reportedUserId: string | null,
  reason: string,
  /** What the reporter's phone opened and sent, for a chat the server can't read. */
  evidence?: string | null,
) {
  const messages = await prisma.message.findMany({
    where: { conversationId, type: "TEXT", isDeleted: false, ...(reportedUserId ? { senderId: reportedUserId } : {}) },
    orderBy: { createdAt: "desc" },
    take: 10,
    select: { content: true },
  });
  screen({
    type: "chat_report",
    id: reportId,
    userId: reportedUserId,
    text: evidence || messages.reverse().map((m) => `- ${m.content}`).join("\n"),
    reportReason: reason,
  });
}

/** A reported post: its text and picture, with the reporter's reason. */
export async function screenReportedPost(postId: string, reason: string) {
  const p = await prisma.post.findUnique({ where: { id: postId }, select: { userId: true, caption: true, altText: true, imageUrl: true } });
  if (p) screen({ type: "post", id: postId, userId: p.userId, text: [p.caption, p.altText].filter(Boolean).join("\n"), imageUrl: p.imageUrl, reportReason: reason });
}
