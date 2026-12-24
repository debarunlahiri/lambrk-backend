import { prisma } from '../../../config/prisma';

/**
 * Takes this person's next view of a video, if one is due. The row is updated only when the last counted view
 * is old enough, so two requests arriving together can't both count.
 */
export async function claimVideoView(userId: string, postId: string, before: Date, now: Date) {
  await prisma.videoWatch.createMany({ data: [{ userId, postId }], skipDuplicates: true });
  const { count } = await prisma.videoWatch.updateMany({
    where: { userId, postId, OR: [{ viewedAt: null }, { viewedAt: { lt: before } }] },
    data: { viewedAt: now, views: { increment: 1 } },
  });
  return count > 0;
}

/** The same for a post that was only seen: true when this sighting is a new view. */
export async function claimPostView(userId: string, postId: string, source: string, before: Date, now: Date) {
  const again = await prisma.postView.updateMany({
    where: { userId, postId, viewedAt: { lt: before } },
    data: { views: { increment: 1 }, viewedAt: now },
  });
  if (again.count) return true;
  const first = await prisma.postView.createMany({
    data: [{ userId, postId, source, viewedAt: now }],
    skipDuplicates: true,
  });
  return first.count > 0;
}

/** Puts one view on the video's total and on that day. */
export async function addVideoView(postId: string, day: Date) {
  const [post] = await prisma.$transaction([
    prisma.post.update({ where: { id: postId }, data: { viewCount: { increment: 1 } }, select: { viewCount: true } }),
    prisma.videoDaily.upsert({
      where: { postId_day: { postId, day } },
      create: { postId, day, views: 1 },
      update: { views: { increment: 1 } },
    }),
  ]);
  return post.viewCount;
}
