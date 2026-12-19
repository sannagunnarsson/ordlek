import type { AiProvider } from './index.ts';

/**
 * Any OpenAI-compatible Chat Completions endpoint (non-Claude providers):
 *  - Google Gemini free tier: AI_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai  AI_MODEL=gemini-2.5-flash
 *  - Groq: https://api.groq.com/openai/v1 · OpenRouter: https://openrouter.ai/api/v1
 *  - Local Ollama: http://localhost:11434/v1 (no key)
 */
export function openaiProvider(): AiProvider {
  const base = (process.env.AI_BASE_URL ?? 'http://localhost:11434/v1').replace(/\/$/, '');
  const model = process.env.AI_MODEL ?? 'llama3.1';
  const key = process.env.AI_API_KEY;
  return {
    name: 'openai-compatible',
    model,
    async json({ system, input, schema, maxTokens }) {
      const res = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        signal: AbortSignal.timeout(30_000),
        headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify({
          model,
          max_tokens: maxTokens,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: `${system}\nJSON schema:\n${JSON.stringify(schema)}` },
            { role: 'user', content: JSON.stringify(input) },
          ],
        }),
      });
      if (!res.ok) throw new Error(`ai_http_${res.status}`);
      const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
      const content = data.choices?.[0]?.message?.content ?? '';
      const match = content.match(/\{[\s\S]*\}/);
      if (!match) throw new Error('ai_bad_output');
      return JSON.parse(match[0]);
    },
  };
}
