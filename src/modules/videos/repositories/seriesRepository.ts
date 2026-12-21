import { prisma } from '../../../config/prisma';

export function listVideoDailies(postIds: string[], from: Date) {
  return prisma.videoDaily.findMany({ where: { postId: { in: postIds }, day: { gte: from } } });
}

export function listVotes(where: { postId: { in: string[] }; createdAt: { gte: Date }; userId: { not: string } }) {
  return prisma.vote.findMany({ where: { ...where, voteType: { gt: 0 } }, select: { createdAt: true } });
}

export function listComments(where: { postId: { in: string[] }; createdAt: { gte: Date }; userId: { not: string } }) {
  return prisma.comment.findMany({ where: { ...where, isDeleted: false }, select: { createdAt: true } });
}
