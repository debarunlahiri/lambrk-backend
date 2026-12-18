import { prisma } from "../../config/prisma";
import { centroid, similarity, vectorOf } from "./embeddings";
import { aiConfigured } from "./provider";

const DAYS_90 = 90 * 24 * 60 * 60 * 1000;

/**
 * Communities a person might like, best first: those closest in meaning to what they post, upvote and comment on and
 * to the communities they have joined, with a small lift for bigger ones. Without enough activity (or without an AI
 * for the vectors) the biggest communities they haven't joined are suggested instead.
 */
export async function recommendCommunities(userId: string, limit = 10): Promise<string[]> {
  const since = new Date(Date.now() - DAYS_90);
  const [joined, banned, authored, upvoted, commented] = await Promise.all([
    prisma.communityMember.findMany({ where: { userId }, select: { communityId: true } }),
    prisma.communityBan.findMany({ where: { userId }, select: { communityId: true } }),
    prisma.post.findMany({ where: { userId, createdAt: { gte: since }, isDeleted: false }, orderBy: { createdAt: "desc" }, take: 40, select: { id: true } }),
    prisma.vote.findMany({ where: { userId, voteType: { gt: 0 }, createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: 60, select: { postId: true } }),
    prisma.comment.findMany({ where: { userId, createdAt: { gte: since }, isDeleted: false }, orderBy: { createdAt: "desc" }, take: 40, select: { postId: true } }),
  ]);
  const have = new Set([...joined.map((j) => j.communityId), ...banned.map((b) => b.communityId)]);

  const candidates = await prisma.community.findMany({
    where: { isPublic: true, creatorId: { not: userId }, id: { notIn: [...have] } },
    select: { id: true, _count: { select: { members: true } } },
    take: 500,
  });
  const popularity = (members: number) => 0.05 * Math.log10(members + 1);
  const byPopularity = () =>
    candidates
      .sort((a, b) => b._count.members - a._count.members)
      .slice(0, limit)
      .map((c) => c.id);
  if (!aiConfigured() || !candidates.length) return byPopularity();

  // What the person is into: the posts they wrote count most, then what they commented on, then upvoted.
  const weights = new Map<string, number>();
  const add = (ids: string[], w: number) => ids.forEach((id) => weights.set(id, (weights.get(id) ?? 0) + w));
  add(authored.map((p) => p.id), 2);
  add(commented.map((c) => c.postId), 1.5);
  add(upvoted.map((v) => v.postId), 1);
  const postIds = [...weights.keys()];
  const fromPosts = await centroid("post", postIds, postIds.map((id) => weights.get(id)!));
  const fromJoined = await centroid("community", joined.map((j) => j.communityId));
  let interest = fromPosts ?? fromJoined;
  if (fromPosts && fromJoined) {
    interest = new Float32Array(fromPosts.length);
    for (let i = 0; i < interest.length; i++) interest[i] = 0.7 * fromPosts[i] + 0.3 * fromJoined[i];
  }
  if (!interest) return byPopularity();

  const scored: { id: string; score: number; close: boolean }[] = [];
  for (const c of candidates) {
    const v = await vectorOf("community", c.id);
    const sim = v ? similarity(interest, v) : 0;
    scored.push({ id: c.id, score: sim + popularity(c._count.members), close: sim >= 0.6 });
  }
  scored.sort((a, b) => b.score - a.score);
  const close = scored.filter((s) => s.close).map((s) => s.id);
  // Fewer close matches than wanted: fill up with the popular ones.
  const rest = byPopularity().filter((id) => !close.includes(id));
  return [...close, ...rest].slice(0, limit);
}
