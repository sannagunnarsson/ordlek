import Anthropic from '@anthropic-ai/sdk';
import type { AiProvider } from './index.ts';

/** Claude via the official SDK. Configure ANTHROPIC_API_KEY (+ optional AI_MODEL). */
export function anthropicProvider(): AiProvider {
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY || process.env.AI_API_KEY, maxRetries: 1, timeout: 30_000 });
  const model = process.env.AI_MODEL || 'claude-opus-5-5';
  return {
    name: 'anthropic',
    model,
    async json({ system, input, schema, maxTokens }) {
      const res = await client.messages.create({
        model,
        max_tokens: Math.max(maxTokens * 4, 2000), // headroom for adaptive thinking
        system,
        output_config: { effort: 'low', format: { type: 'json_schema', schema } },
        messages: [{ role: 'user', content: JSON.stringify(input) }],
      });
      if (res.stop_reason === 'refusal') throw new Error('ai_refused');
      const text = res.content.find((b) => b.type === 'text');
      if (!text || text.type !== 'text') throw new Error('ai_bad_output');
      return JSON.parse(text.text);
    },
  };
}
