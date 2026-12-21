import * as linkRepo from '../repositories/linkRepository';
import { Response } from 'express';
import { SHORT_CODE } from '../../../utils/shortCode';

import { AuthenticatedRequest } from '../../../middleware/authenticate';
import { apiError } from '../../../utils/apiError';

const KINDS = ['SHARE', 'OPEN'];

const SOURCES = ['android', 'web'];

async function targetOf(link: string) {
  let parts: string[];
  try {
    const url = new URL(link);
    parts = url.pathname.split('/').filter(Boolean);
  } catch {
    return null;
  }
  const [first, second] = parts;
  const postKey =
    parts.length === 2 && first === 'post' ? second : parts.length === 1 && SHORT_CODE.test(first) ? first : null;
  if (postKey) {
    const post = await linkRepo.findFirstPost(postKey);
    return post && { targetType: 'post', targetId: post.id, ownerId: post.userId };
  }
  const username = parts.length === 2 && first === 'user' ? second : parts.length === 1 ? first : null;
  if (!username) return null;
  const user = await linkRepo.findFirstUser(username);
  return user && { targetType: 'profile', targetId: user.id, ownerId: user.id };
}

export const recordLinkEvents = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { kind, link, channel, source } = req.body ?? {};
    if (!KINDS.includes(kind) || !SOURCES.includes(source) || typeof link !== 'string' || link.length > 300) {
      return void res.status(400).json({ success: false, error: 'That record is not valid' });
    }
    const target = await targetOf(link);
    // A link to nothing is not worth keeping, and saying so would tell a stranger what exists.
    if (target) {
      await linkRepo.createLinkEvent({
        kind,
        source,
        link: link.slice(0, 300),
        channel: typeof channel === 'string' ? channel.slice(0, 40) : null,
        userId: req.user?.userId ?? null,
        ...target,
      });
    }
    res.status(201).json({ success: true, data: {} });
  } catch (error: any) {
    const e = apiError(error);
    res.status(e.status).json({ success: false, error: e.message });
  }
};
