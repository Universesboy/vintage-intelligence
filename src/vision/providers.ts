/**
 * Vision providers. Switch with env VISION_PROVIDER = workers-ai (default) | anthropic.
 * Photos are passed through in memory only; nothing is stored.
 */
import Anthropic from '@anthropic-ai/sdk';
import { VISION_PROMPT, PART_ZH, type Part } from './identify';

export interface Photo { part: Part; mime: 'image/jpeg' | 'image/png' | 'image/webp'; base64: string }
export interface VisionCall { text: unknown; provider: string; model: string; tokensIn: number | null; tokensOut: number | null; usd: number | null }

export const WORKERS_AI_MODEL = '@cf/meta/llama-4-scout-17b-16e-instruct';
/** USD per million tokens, https://developers.cloudflare.com/workers-ai/platform/pricing/ (checked 2026-12-11). */
const WAI_PRICE = { in: 0.27, out: 0.85 };
export const ANTHROPIC_MODEL = 'claude-opus-5-5';
/** USD per million tokens (claude-api skill model table, cached 2026-11-03). */
const ANT_PRICE = { in: 4, out: 20 };

const label = (p: Photo, i: number) => (p.part === 'other' ? `Photo ${i + 1}` : `Photo ${i + 1}: ${p.part} (${PART_ZH[p.part]})`);

export interface AiBinding { run(model: string, input: unknown): Promise<unknown> }

export async function callWorkersAi(ai: AiBinding, photos: Photo[]): Promise<VisionCall> {
  const content: unknown[] = [{ type: 'text', text: VISION_PROMPT }];
  photos.forEach((p, i) => {
    content.push({ type: 'text', text: label(p, i) });
    content.push({ type: 'image_url', image_url: { url: `data:${p.mime};base64,${p.base64}` } });
  });
  const r = (await ai.run(WORKERS_AI_MODEL, {
    messages: [{ role: 'user', content }],
    max_tokens: 2000,
    temperature: 0.1,
    response_format: { type: 'json_object' },
  })) as { response?: unknown; usage?: { prompt_tokens?: number; completion_tokens?: number } };
  const ti = r.usage?.prompt_tokens ?? null, to = r.usage?.completion_tokens ?? null;
  return { text: r.response ?? '', provider: 'workers-ai', model: WORKERS_AI_MODEL, tokensIn: ti, tokensOut: to,
    usd: ti !== null && to !== null ? (ti * WAI_PRICE.in + to * WAI_PRICE.out) / 1e6 : null };
}

export async function callAnthropic(apiKey: string, photos: Photo[]): Promise<VisionCall> {
  const client = new Anthropic({ apiKey });
  const content: Anthropic.Beta.BetaContentBlockParam[] = [];
  photos.forEach((p, i) => {
    content.push({ type: 'text', text: label(p, i) });
    content.push({ type: 'image', source: { type: 'base64', media_type: p.mime, data: p.base64 } });
  });
  content.push({ type: 'text', text: VISION_PROMPT });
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
