/**
 * Vision providers. Switch with env VISION_PROVIDER = workers-ai (default) | anthropic.
 * Photos are passed through in memory only; nothing is stored.
 */
import Anthropic from '@anthropic-ai/sdk';
import { VISION_PROMPT, PART_ZH, type Part } from './identify';

export interface Photo { part: Part; mime: 'image/jpeg' | 'image/png' | 'image/webp'; base64: string }
export interface VisionCall { text: unknown; provider: string; model: string; tokensIn: number | null; tokensOut: number | null; usd: number | null }

export const WORKERS_AI_MODEL = '@cf/meta/llama-4-scout-17b-16e-instruct';
/**
 * Vision-capable Workers AI models we can switch between (env VISION_MODEL, or ?model= for A/B runs).
 * USD per million tokens from each model's page on developers.cloudflare.com/workers-ai/models (checked 2026-12-11).
 */
export const WAI_MODELS: Record<string, { in: number; out: number }> = {
  '@cf/meta/llama-4-scout-17b-16e-instruct': { in: 0.27, out: 0.85 },
  '@cf/qwen/qwen3.8-27b': { in: 0.45, out: 3.2 },
  '@cf/mistralai/mistral-small-3.1-24b-instruct': { in: 0.35, out: 0.56 },
  '@cf/deepseek-ai/deepseek-v4.1-flash-1017': { in: 0.3, out: 1.2 },
  '@cf/zai-org/glm-5.3-flash': { in: 0.15, out: 0.5 },
};
export const ANTHROPIC_MODEL = 'claude-opus-5-5';
/** USD per million tokens (claude-api skill model table, cached 2026-11-03). */
const ANT_PRICE = { in: 4, out: 20 };

const label = (p: Photo, i: number) => (p.part === 'other' ? `Photo ${i + 1}` : `Photo ${i + 1}: ${p.part} (${PART_ZH[p.part]})`);

export interface AiBinding { run(model: string, input: unknown): Promise<unknown> }

/** Second reader for the brand cross-check: a different model family from the default. */
export const CROSS_CHECK_MODEL = '@cf/mistralai/mistral-small-3.1-24b-instruct';

export async function callWorkersAi(ai: AiBinding, photos: Photo[], model = WORKERS_AI_MODEL, prompt = VISION_PROMPT): Promise<VisionCall> {
  const content: unknown[] = [{ type: 'text', text: prompt }];
  photos.forEach((p, i) => {
    content.push({ type: 'text', text: label(p, i) });
    content.push({ type: 'image_url', image_url: { url: `data:${p.mime};base64,${p.base64}` } });
  });
  const price = WAI_MODELS[model] ?? WAI_MODELS[WORKERS_AI_MODEL]!;
  const r = (await ai.run(model, {
    messages: [{ role: 'user', content }],
    max_tokens: 4000,
    temperature: 0.1,
    response_format: { type: 'json_object' },
  })) as { response?: unknown; choices?: { message?: { content?: unknown } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
  const ti = r.usage?.prompt_tokens ?? null, to = r.usage?.completion_tokens ?? null;
  // Older models answer in `response`, OpenAI-style ones in choices[0].message.content.
  const text = r.response ?? r.choices?.[0]?.message?.content ?? '';
  return { text, provider: 'workers-ai', model, tokensIn: ti, tokensOut: to,
    usd: ti !== null && to !== null ? (ti * price.in + to * price.out) / 1e6 : null };
}

export async function callAnthropic(apiKey: string, photos: Photo[], prompt = VISION_PROMPT): Promise<VisionCall> {
  const client = new Anthropic({ apiKey });
  const content: Anthropic.Beta.BetaContentBlockParam[] = [];
  photos.forEach((p, i) => {
    content.push({ type: 'text', text: label(p, i) });
    content.push({ type: 'image', source: { type: 'base64', media_type: p.mime, data: p.base64 } });
  });
  content.push({ type: 'text', text: prompt });
  const msg = await client.beta.messages.create({
    model: ANTHROPIC_MODEL,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'medium' },
    messages: [{ role: 'user', content }],
  });
  if (msg.stop_reason === 'refusal') throw new Error('模型拒绝处理这些照片');
  const text = msg.content.map(b => (b.type === 'text' ? b.text : '')).join('');
  const ti = msg.usage.input_tokens, to = msg.usage.output_tokens;
  return { text, provider: 'anthropic', model: msg.model, tokensIn: ti, tokensOut: to, usd: (ti * ANT_PRICE.in + to * ANT_PRICE.out) / 1e6 };
}
