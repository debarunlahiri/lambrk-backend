import { aiConfigured, aiJson } from './aiProvider';

/**
 * Quick-reply suggestions for a chat message, written by the AI in the language of the message.
 * The key stays on the server; the apps only ever receive the three short replies.
 * Returns [] when no AI is set up, on any error, or when it is slower than [TIMEOUT_MS]: the app then falls back
 * to its own simple suggestions, and the push is never held up for long.
 */
const TIMEOUT_MS = Number(process.env.AI_REPLY_TIMEOUT_MS) || 2500;

const INSTRUCTION =
  'You write quick-reply buttons for a chat app. You get the newest message someone received (and maybe a few ' +
  'earlier ones for context). Reply with exactly 3 different short replies the RECEIVER could tap to answer it. ' +
  'Rules: write every reply in the same language and script as the newest message (Hindi in Devanagari stays Hindi ' +
  'in Devanagari, Hinglish stays Hinglish, Arabic stays Arabic, and so on); each reply is at most 5 words and ' +
  'sounds like a real person texting; make them different in meaning (for example agree, decline or neutral, and ' +
  'a follow-up question when it fits); an emoji is fine; never repeat the message back; no quotation marks. ' +
  'If the message is not something to answer (a link, a location, only a symbol) return friendly acknowledgements.';

export async function suggestReplies(latest: string, earlier: string[] = []): Promise<string[]> {
  const text = latest.trim().slice(0, 500);
  if (!aiConfigured() || !text) return [];
  const context = earlier.length
    ? `Earlier messages in this chat, oldest first ("Me:" is the person who will reply, "Them:" is the sender of the newest message):\n${earlier.map((m) => `- ${m.slice(0, 200)}`).join('\n')}\n\n`
    : '';
  const list = await aiJson<unknown>({
    system: INSTRUCTION,
    parts: [{ text: `${context}Newest message:\n${text}` }],
    schema: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'string' } },
    temperature: 0.7,
    maxTokens: 120,
    timeoutMs: TIMEOUT_MS,
  });
  if (!Array.isArray(list)) return [];
  return list
    .filter((s): s is string => typeof s === 'string')
    .map((s) =>
      s
        .trim()
        .replace(/^["“]|["”]$/g, '')
        .slice(0, 40),
    )
    .filter(Boolean)
    .slice(0, 3);
}
