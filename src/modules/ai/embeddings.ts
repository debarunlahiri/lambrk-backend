import { createHash } from "crypto";
import { prisma } from "../../config/prisma";
import { ai, aiConfigured } from "./provider";

/**
 * Meaning-based search and recommendations. Each post and community gets a vector (see the Embedding table); a
 * question or a person's interests become a vector too, and the closest ones win. Vectors are kept in memory for the
 * comparison (one process, a few thousand rows at most), and only those from the model in use are compared.
 */
export type Kind = "post" | "community";

const vectors = new Map<Kind, Map<string, Float32Array>>();
const loaded = new Map<Kind, string>(); // kind -> model whose vectors are in memory

const unit = (v: number[]): Float32Array => {
  const out = Float32Array.from(v);
  const norm = Math.sqrt(out.reduce((s, x) => s + x * x, 0)) || 1;
  for (let i = 0; i < out.length; i++) out[i] /= norm;
  return out;
};

const dot = (a: Float32Array, b: Float32Array) => {
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) s += a[i] * b[i];
  return s;
};

async function store(kind: Kind): Promise<Map<string, Float32Array>> {
  const model = ai().embeddingModel;
  if (loaded.get(kind) !== model) {
    const rows = await prisma.embedding.findMany({ where: { kind, model }, select: { targetId: true, vector: true } });
    vectors.set(kind, new Map(rows.filter((r) => r.vector.length).map((r) => [r.targetId, unit(r.vector)])));
    loaded.set(kind, model);
  }
  return vectors.get(kind)!;
}

/** Stores the vector for one item. Text too short to mean anything is recorded as empty so it isn't retried. */
export async function indexText(kind: Kind, id: string, text: string) {
  if (!aiConfigured()) return;
  const clean = text.trim();
  const model = ai().embeddingModel;
  const textHash = createHash("sha1").update(clean).digest("hex");
  const vector = clean.length >= 3 ? await ai().embed(clean, "document") : [];
  if (!vector) return; // the AI failed: try again on the next backfill
  const data = { model, vector: vector.length ? Array.from(unit(vector)) : [], textHash };
  await prisma.embedding.upsert({
    where: { kind_targetId: { kind, targetId: id } },
    create: { kind, targetId: id, ...data },
    update: data,
  });
  const mem = await store(kind);
  if (data.vector.length) mem.set(id, Float32Array.from(data.vector));
  else mem.delete(id);
}

/** The app fills the description with a placeholder when none is written; it says nothing about the post. */
const PLACEHOLDER = /^(image|video|gif|photo|photos|text)$/i;

export const postText = (p: { caption?: string | null; altText?: string | null }) => {
  const caption = p.caption?.trim() ?? "";
  const alt = p.altText?.trim() ?? "";
  return [caption, alt && alt !== caption && !PLACEHOLDER.test(alt) ? alt : ""].filter(Boolean).join("\n");
};

export const communityText = (c: { displayName: string; name: string; description?: string | null }) =>
  [c.displayName, c.name, c.description].filter(Boolean).join("\n");

export async function indexPost(id: string) {
  const p = await prisma.post.findUnique({ where: { id }, select: { caption: true, altText: true, isDeleted: true } });
  if (p && !p.isDeleted) await indexText("post", id, postText(p));
}

export async function indexCommunity(id: string) {
  const c = await prisma.community.findUnique({ where: { id }, select: { name: true, displayName: true, description: true } });
  if (c) await indexText("community", id, communityText(c));
}

const queryCache = new Map<string, Float32Array>();

/** The vector for something a person typed. Remembered for a while: people repeat searches. */
export async function embedQuery(text: string): Promise<Float32Array | null> {
  const q = text.trim().toLowerCase().slice(0, 200);
  if (!aiConfigured() || q.length < 3) return null;
  const key = `${ai().embeddingModel}|${q}`;
  const hit = queryCache.get(key);
  if (hit) return hit;
  const v = await ai().embed(q, "query");
  if (!v) return null;
  const vec = unit(v);
  if (queryCache.size > 500) queryCache.delete(queryCache.keys().next().value as string);
  queryCache.set(key, vec);
  return vec;
}

/** The [limit] items closest in meaning to [query], best first, scoring at least [min] (0 to 1). */
export async function nearest(kind: Kind, query: Float32Array, limit: number, min = 0.7) {
  const mem = await store(kind);
  const scored: { id: string; score: number }[] = [];
  mem.forEach((v, id) => {
    const score = dot(query, v);
    if (score >= min) scored.push({ id, score });
  });
  return scored.sort((a, b) => b.score - a.score).slice(0, limit);
}

/** One vector standing for several items (their average), or null when none has one. */
export async function centroid(kind: Kind, ids: string[], weights?: number[]): Promise<Float32Array | null> {
  const mem = await store(kind);
  let sum: Float32Array | null = null;
  ids.forEach((id, i) => {
    const v = mem.get(id);
    if (!v) return;
    sum ??= new Float32Array(v.length);
    const w = weights?.[i] ?? 1;
    for (let k = 0; k < v.length; k++) sum[k] += v[k] * w;
  });
  if (!sum) return null;
  const out: Float32Array = sum;
  return unit(Array.from(out));
}

export const similarity = dot;
export const vectorOf = async (kind: Kind, id: string) => (await store(kind)).get(id);

/** Embeds what has no vector yet (newest first), a few at a time. Returns how many were done. */
export async function backfillEmbeddings(batch = 25): Promise<number> {
  if (!aiConfigured()) return 0;
  const model = ai().embeddingModel;
  let done = 0;
  const have = async (kind: Kind) =>
    (await prisma.embedding.findMany({ where: { kind, model }, select: { targetId: true } })).map((r) => r.targetId);

  const posts = await prisma.post.findMany({
    where: { isDeleted: false, id: { notIn: await have("post") } },
    orderBy: { createdAt: "desc" },
    take: batch,
    select: { id: true, caption: true, altText: true },
  });
  for (const p of posts) {
    await indexText("post", p.id, postText(p)).catch(() => {});
    done++;
  }
  const communities = await prisma.community.findMany({
    where: { id: { notIn: await have("community") } },
    take: batch,
    select: { id: true, name: true, displayName: true, description: true },
  });
  for (const c of communities) {
    await indexText("community", c.id, communityText(c)).catch(() => {});
    done++;
  }
  return done;
}

/** At start, then every few minutes while there is a backlog, and hourly after that. */
export function startEmbeddingBackfill() {
  const run = async () => {
    let next = 60 * 60 * 1000;
    try {
      if ((await backfillEmbeddings()) > 0) next = 20 * 1000;
    } catch (e) {
      console.error("Embedding backfill failed:", e);
    }
    setTimeout(run, next).unref();
  };
  setTimeout(run, 5000).unref();
}
