import type { AiProvider, GenerateRequest } from '../services/aiProvider';

/** Google Gemini over its REST API. Settings: GEMINI_API_KEY, GEMINI_MODEL, GEMINI_EMBEDDING_MODEL. */
const key = () => process.env.GEMINI_API_KEY?.trim();
const model = () => process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite';
const embeddingModel = () => process.env.GEMINI_EMBEDDING_MODEL?.trim() || 'gemini-embedding-001';
const DIMENSIONS = 256;
const BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

/** Gemini wants its schema types in capitals. */
const upper = (schema: any): any =>
  Array.isArray(schema)
    ? schema.map(upper)
    : schema && typeof schema === 'object'
      ? Object.fromEntries(
          Object.entries(schema).map(([k, v]) => [
            k,
            k === 'type' && typeof v === 'string' ? v.toUpperCase() : upper(v),
          ]),
        )
      : schema;

async function call(url: string, body: unknown, timeoutMs: number): Promise<any | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key()! },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      console.error(`[ai:gemini] ${res.status} ${(await res.text()).slice(0, 200)}`);
      return null;
    }
    return await res.json();
  } catch (e: any) {
    if (e?.name !== 'AbortError') console.error('[ai:gemini] failed:', e?.message || e);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export const geminiProvider: AiProvider = {
  id: 'gemini',
  get model() {
    return model();
  },
  get embeddingModel() {
    return `${embeddingModel()}:${DIMENSIONS}`;
  },
  configured: () => !!key(),

  async generate(r: GenerateRequest) {
    if (!key()) return null;
    const body: any = await call(
      `${BASE}/${model()}:generateContent`,
      {
        systemInstruction: { parts: [{ text: r.system }] },
        contents: [
          {
            role: 'user',
            parts: r.parts.map((p) =>
              'text' in p
                ? { text: p.text }
                : { inline_data: { mime_type: p.image.mime, data: p.image.data.toString('base64') } },
            ),
          },
        ],
        generationConfig: {
          temperature: r.temperature ?? 0.4,
          maxOutputTokens: r.maxTokens ?? 300,
          ...(r.schema ? { responseMimeType: 'application/json', responseSchema: upper(r.schema) } : {}),
        },
      },
      r.timeoutMs ?? 8000,
    );
    const text = body?.candidates?.[0]?.content?.parts?.[0]?.text;
    return typeof text === 'string' ? text : null;
  },

  async embed(text, purpose) {
    if (!key() || !text.trim()) return null;
    const body: any = await call(
      `${BASE}/${embeddingModel()}:embedContent`,
      {
        content: { parts: [{ text: text.slice(0, 2000) }] },
        taskType: purpose === 'query' ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT',
        outputDimensionality: DIMENSIONS,
      },
      8000,
    );
    const values = body?.embedding?.values;
    return Array.isArray(values) ? values : null;
  },
};
