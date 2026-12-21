export interface Video {
  userId: string;
  categoryId: string | null;
  communityId: string | null;
  tags: string[];
}

/** How well [other] suits someone watching [current]. Likeness first, popularity to break ties. */
export function relatedness(
  current: Video,
  other: Video & { netScore: number; commentCount: number; viewCount: number; createdAt: Date },
  watched: boolean,
  now = Date.now(),
): number {
  const tags = new Set(current.tags.map((t) => t.toLowerCase()));
  const shared = other.tags.filter((t) => tags.has(t.toLowerCase())).length;
  const days = Math.max(0, now - other.createdAt.getTime()) / 86_400_000;
  return (
    Math.min(shared, 4) * 2 +
    (current.categoryId && other.categoryId === current.categoryId ? 3 : 0) +
    (other.userId === current.userId ? 2 : 0) +
    (current.communityId && other.communityId === current.communityId ? 1.5 : 0) +
    Math.log10(1 + Math.max(0, other.netScore) + other.commentCount + other.viewCount / 10) +
    Math.exp(-days / 14) -
    (watched ? 5 : 0)
  );
}
