import type { Kind } from '../types';
import { prisma } from '../../../config/prisma';

export function listEmbeddings(kind: Kind, model: string) {
  return prisma.embedding.findMany({ where: { kind, model }, select: { targetId: true, vector: true } });
}

export function upsertEmbedding(kind: Kind, id: string, data: { model: string; vector: number[]; textHash: string }) {
  return prisma.embedding.upsert({
    where: { kind_targetId: { kind, targetId: id } },
    create: { kind, targetId: id, ...data },
    update: data,
  });
}

export function findPost(id: string) {
  return prisma.post.findUnique({ where: { id }, select: { caption: true, altText: true, isDeleted: true } });
}

export function findCommunity(id: string) {
  return prisma.community.findUnique({
    where: { id },
    select: { name: true, displayName: true, description: true },
  });
}

export function listEmbeddingsForBackfillEmbeddings(kind: Kind, model: string) {
  return prisma.embedding.findMany({ where: { kind, model }, select: { targetId: true } });
}

export function listPosts(have: string[], batch: number) {
  return prisma.post.findMany({
    where: { isDeleted: false, id: { notIn: have } },
    orderBy: { createdAt: 'desc' },
    take: batch,
    select: { id: true, caption: true, altText: true },
  });
}

export function listCommunities(have: string[], batch: number) {
  return prisma.community.findMany({
    where: { id: { notIn: have } },
    take: batch,
    select: { id: true, name: true, displayName: true, description: true },
  });
}
