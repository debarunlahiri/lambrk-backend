import { feedFilter, visibleAuthor } from "../../../utils/privacy";
import { randomUUID } from "crypto";
import { prisma } from "../../../config/prisma";

/**
 * The LoopMix "For you" order: what the viewer likes and watches, plus a good deal of chance.
 * A ranked list is made once per scroll session and paged through, so pages never repeat or skip.
 */

const NEWEST_POOL = 400;
const TOP_POOL = 100;
/** How much luck counts; higher shuffles more. */
const RANDOMNESS = 3;
/** Every nth clip is picked blind, so the feed keeps trying new things. */
const EXPLORE_EVERY = 4;
const MAX_SESSIONS = 300;

export interface Candidate {
  id: string;
  userId: string;
  communityId: string | null;
  caption: string | null;
  netScore: number;
  commentCount: number;
  createdAt: Date;
}

type Taste = Pick<Candidate, "userId" | "communityId" | "caption">;

export interface Profile {
  authors: Map<string, number>;
  communities: Map<string, number>;
  tags: Map<string, number>;
  following: Set<string>;
  seen: Set<string>;
  blocked: Set<string>;
}

const emptyProfile = (): Profile => ({
  authors: new Map(),
  communities: new Map(),
  tags: new Map(),
  following: new Set(),
  seen: new Set(),
  blocked: new Set(),
});

const hashtags = (caption: string | null) =>
  [...new Set((caption?.match(/#[\p{L}\p{N}_]+/gu) ?? []).map((t) => t.toLowerCase()))];

export function learn(profile: Profile, post: Taste, weight: number) {
  const add = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + weight);
  add(profile.authors, post.userId);
  if (post.communityId) add(profile.communities, post.communityId);
  for (const tag of hashtags(post.caption)) add(profile.tags, tag);
}

/** Watched to the end or again counts for the clip; swiped away at once counts against it. */
export const watchWeight = (completion: number) =>
  completion >= 1.5 ? 2 : completion >= 0.7 ? 1 : completion < 0.2 ? -1 : 0;

async function loadProfile(userId: string): Promise<Profile> {
  const profile = emptyProfile();
  const post = { select: { userId: true, communityId: true, caption: true } };
  const latest = { orderBy: { createdAt: "desc" as const } };

  const [votes, saved, comments, views, follows] = await Promise.all([
    prisma.vote.findMany({ where: { userId }, ...latest, take: 200, select: { postId: true, voteType: true, post } }),
    prisma.savedPost.findMany({ where: { userId }, ...latest, take: 100, select: { post } }),
    prisma.comment.findMany({ where: { userId, isDeleted: false }, ...latest, take: 100, select: { post } }),
    prisma.reelView.findMany({
      where: { userId },
      orderBy: { updatedAt: "desc" },
      take: 500,
      select: { postId: true, completion: true, views: true, notInterested: true, post },
    }),
    prisma.follow.findMany({ where: { followerId: userId }, select: { followingId: true } }),
  ]);

  for (const v of votes) {
    learn(profile, v.post, v.voteType > 0 ? 2 : -3);
    if (v.voteType < 0) profile.blocked.add(v.postId);
  }
  for (const s of saved) learn(profile, s.post, 3);
  for (const c of comments) learn(profile, c.post, 1);
  for (const v of views) {
    if (v.views > 0) {
      profile.seen.add(v.postId);
      learn(profile, v.post, watchWeight(v.completion));
    }
    if (v.notInterested) {
      profile.blocked.add(v.postId);
      learn(profile, v.post, -4);
    }
  }
  for (const f of follows) profile.following.add(f.followingId);
  return profile;
}

/** Squashes a running total into -1..1, so one heavy favourite can't take over the feed. */
const leaning = (map: Map<string, number>, key: string | null) => Math.tanh(((key && map.get(key)) || 0) / 4);

export function score(c: Candidate, profile: Profile, viewerId: string | undefined, now: number, random: () => number) {
  const tags = hashtags(c.caption);
  const tagLeaning = tags.length ? tags.reduce((sum, t) => sum + leaning(profile.tags, t), 0) / tags.length : 0;
  const ageDays = (now - c.createdAt.getTime()) / 86_400_000;

  return (
    3 * leaning(profile.authors, c.userId) +
    1.5 * leaning(profile.communities, c.communityId) +
    2 * tagLeaning +
    (profile.following.has(c.userId) ? 1.5 : 0) +
    Math.log10(1 + Math.max(0, c.netScore) + c.commentCount) -
    (c.netScore < 0 ? 1 : 0) +
    2 * Math.exp(-ageDays / 7) +
    RANDOMNESS * random() -
    (c.userId === viewerId ? 4 : 0)
  );
}

/** Best first, with blind picks mixed in and the same creator kept from playing twice in a row. */
function arrange(ranked: Candidate[], random: () => number): Candidate[] {
  const left = [...ranked];
  const out: Candidate[] = [];
  while (left.length) {
    const previous = out[out.length - 1]?.userId;
    let i = out.length % EXPLORE_EVERY === EXPLORE_EVERY - 1 ? Math.floor(random() * left.length) : 0;
    if (left[i].userId === previous) {
      const other = left.findIndex((c) => c.userId !== previous);
      if (other >= 0) i = other;
    }
    out.push(...left.splice(i, 1));
  }
  return out;
}

/** Ids in playing order. A clip the viewer has watched is not offered again. */
export function rank(
  candidates: Candidate[],
  profile: Profile,
  viewerId?: string,
  now = Date.now(),
  random: () => number = Math.random,
): string[] {
  const allowed = candidates.filter((c) => !profile.blocked.has(c.id) && !profile.seen.has(c.id));
  const order = (list: Candidate[]) =>
    arrange(
      list
        .map((c) => ({ c, s: score(c, profile, viewerId, now, random) }))
        .sort((a, b) => b.s - a.s)
        .map((x) => x.c),
      random,
    );
  return order(allowed).map((c) => c.id);
}

// Ranked lists of the sessions being scrolled, oldest first. One server process, so memory will do.
const sessions = new Map<string, { viewerId?: string; ids: string[] }>();

async function newSession(viewerId?: string) {
  const select = {
    id: true,
    userId: true,
    communityId: true,
    caption: true,
    netScore: true,
    commentCount: true,
    createdAt: true,
  };
  const where = {
    isDeleted: false,
    isLoopMix: true,
    user: visibleAuthor(viewerId),
    AND: await feedFilter(viewerId),
    ...(viewerId ? { reelViews: { none: { userId: viewerId, views: { gt: 0 } } } } : {}),
  };
  const [newest, top, profile] = await Promise.all([
    prisma.post.findMany({ where, select, orderBy: { createdAt: "desc" }, take: NEWEST_POOL }),
    prisma.post.findMany({ where, select, orderBy: { netScore: "desc" }, take: TOP_POOL }),
    viewerId ? loadProfile(viewerId) : Promise.resolve(emptyProfile()),
  ]);
  const pool = [...new Map([...newest, ...top].map((c) => [c.id, c])).values()];

  const sessionId = randomUUID();
  const session = { viewerId, ids: rank(pool, profile, viewerId) };
  sessions.set(sessionId, session);
  if (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value!);
  return { sessionId, session };
}

/** The ids on one page. A cursor from a forgotten session (e.g. after a restart) starts a fresh one. */
export async function forYouPage(cursor: string | undefined, limit: number, viewerId?: string) {
  const [, id, from] = /^fy\.([0-9a-f-]+)\.(\d+)$/.exec(cursor ?? "") ?? [];
  const known = id ? sessions.get(id) : undefined;
  const { sessionId, session, offset } =
    known && known.viewerId === viewerId
      ? { sessionId: id, session: known, offset: Number(from) }
      : { ...(await newSession(viewerId)), offset: 0 };

  const end = offset + limit;
  const hasMore = end < session.ids.length;
  return { ids: session.ids.slice(offset, end), nextCursor: hasMore ? `fy.${sessionId}.${end}` : null, hasMore };
}
