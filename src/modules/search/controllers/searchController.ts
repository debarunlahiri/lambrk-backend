import { visibleAuthor } from '../../../repositories/privacyRepository';
import * as searchRepo from '../repositories/searchRepository';
import { person } from '../repositories/searchRepository';
import { Request, Response } from 'express';
import { AuthenticatedRequest } from '../../../middleware/authenticate';
import { feedFilter } from '../../../utils/privacy';

import { aiFeatureOn } from '../../ai/services/replyQuotaService';
import { embedQuery, nearest } from '../../ai/services/embeddingService';
import { apiError } from '../../../utils/apiError';

/**
 * One search across people, posts (LoopMix clips included) and comments.
 * Communities are searched with GET /api/communities?search=.
 */

const TYPES = ['all', 'users', 'posts', 'loopmix', 'comments'];

export const search = async (req: Request, res: Response) => {
  try {
    const viewerId = (req as AuthenticatedRequest).user?.userId;
    const q = String(req.query.q ?? '')
      .trim()
      .slice(0, 100);
    const type = String(req.query.type ?? 'all');
    if (!q) return void res.status(400).json({ success: false, error: 'Type something to search' });
    if (!TYPES.includes(type)) return void res.status(400).json({ success: false, error: 'Unknown search type' });

    const wants = (t: string) => type === 'all' || type === t;
    const match = { contains: q, mode: 'insensitive' as const };
    // "@name" and "name" should find the same person.
    const name = {
      contains: q.replace(/^@/, ''),
      mode: 'insensitive' as const,
    };

    const postInclude = {
      user: { select: person },
      extraMedia: { orderBy: { position: 'asc' as const } },
      community: {
        select: { id: true, name: true, displayName: true, iconUrl: true },
      },
      votes: viewerId ? { where: { userId: viewerId }, select: { voteType: true } } : false,
    } as const;
    /** Posts whose words match, then posts that mean something close to the query (when the AI is set up). */
    const searchPosts = async () => {
      const base = {
        isDeleted: false,
        user: { AND: [{ isBanned: false }, visibleAuthor(viewerId)] },
        ...(type === 'all' ? {} : { isLoopMix: type === 'loopmix' }),
        AND: await feedFilter(viewerId),
      };
      const byWords = await searchRepo.listPosts(base, match, postInclude);
      const qv = (await aiFeatureOn(viewerId, 'search')) ? await embedQuery(q) : null;
      const close = qv ? await nearest('post', qv, 20, 0.7) : [];
      const wanted = close.filter((c) => !byWords.some((p) => p.id === c.id));
      if (!wanted.length) return byWords;
      const byMeaning = await searchRepo.listPostsForSearch(base, wanted, postInclude);
      const order = new Map(wanted.map((c, i) => [c.id, i]));
      byMeaning.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
      return [...byWords, ...byMeaning].slice(0, 40);
    };

    const [users, posts, comments] = await Promise.all([
      wants('users') ? searchRepo.listUsers(name) : [],
      wants('posts') || wants('loopmix') ? searchPosts() : [],
      wants('comments') ? searchRepo.listComments(match, viewerId) : [],
    ]);

    res.json({
      success: true,
      data: {
        users,
        posts: (posts as any[]).map((p) => ({
          ...p,
          userVote: p.votes?.[0]?.voteType ?? null,
          votes: undefined,
        })),
        comments,
      },
    });
  } catch (e: any) {
    const err = apiError(e);
    res.status(err.status).json({ success: false, error: err.message });
  }
};
