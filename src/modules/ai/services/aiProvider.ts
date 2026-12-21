import { geminiProvider } from '../providers/gemini';

/**
 * The AI the app talks to, behind one small interface so the model can be swapped. Pick it with AI_PROVIDER
 * (default "gemini"); each provider reads its own settings (see providers/). Nothing outside this folder knows which.
 */
export type AiPart = { text: string } | { image: { mime: string; data: Buffer } };

export interface GenerateRequest {
  system: string;
  parts: AiPart[];
  /** A JSON schema (lower-case "type"s). When given, the answer is JSON in that shape. */
  schema?: Record<string, unknown>;
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
}

export interface AiProvider {
  /** Short name, for logs. */
  id: string;
  /** Which model writes text; and which one makes embeddings (vectors from different ones can't be compared). */
  model: string;
  embeddingModel: string;
  configured(): boolean;
  generate(request: GenerateRequest): Promise<string | null>;
  embed(text: string, purpose: 'document' | 'query'): Promise<number[] | null>;
}

const providers: Record<string, AiProvider> = { gemini: geminiProvider };

export const ai = (): AiProvider =>
  providers[(process.env.AI_PROVIDER || 'gemini').trim().toLowerCase()] ?? geminiProvider;

export const aiConfigured = () => ai().configured();

/** The model's answer parsed as JSON, or null on any failure (callers always have a fallback). */
export async function aiJson<T>(request: GenerateRequest & { schema: Record<string, unknown> }): Promise<T | null> {
  const raw = await ai().generate(request);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export const aiText = (request: Omit<GenerateRequest, 'schema'>) => ai().generate(request);
