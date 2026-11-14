/** Claude API layer — loaded lazily so student pages never download the SDK. */
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import { POS_VALUES } from './ai';

function chunk<T>(arr: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

// ───────────────────────── Claude API ─────────────────────────

const EnrichedWord = z.object({
  word: z.string().describe('The English headword exactly as it should be typed by the student (lowercase unless a proper noun/acronym).'),
  pos: z.enum(POS_VALUES).describe('Part of speech: n, v, adj, adv, prep, phr (phrasal verbs & multi-word expressions), pron, conj, det, int'),
  ipa: z.string().describe('British IPA between slashes, e.g. /ˈpɪktʃə(r)/'),
  meaning: z.string().describe('Short, natural Vietnamese meaning as used in Vietnamese secondary-school textbooks'),
  topic: z.string().describe('Short Vietnamese topic label, e.g. "Sở thích", "Môi trường"'),
  example: z.string().describe('A simple A2–B1 English example sentence (8–14 words) that contains the headword'),
  cloze: z.string().describe('The same example sentence with the headword (or its inflected form) replaced by exactly "_______"; the context must make ONLY this word fit, ruling out close synonyms'),
  distractors: z.array(z.string()).describe('Exactly 3 English distractors with the SAME part of speech, plausible for a student, but NOT synonyms of the headword and not sharing its Vietnamese meaning'),
});

const EnrichedList = z.object({ words: z.array(EnrichedWord) });

const SYSTEM = `You are an expert English teacher for Vietnamese secondary-school students (grades 6–9, Global Success textbooks).
You normalise and enrich vocabulary lists for a flashcard / quiz / typing app.
Rules:
- Keep every headword the teacher supplied, in the same order. Fix obvious typos in the English word only if certain.
- If the teacher already gave a Vietnamese meaning or part of speech, keep it unless clearly wrong.
- Vietnamese meanings: short, accurate, with proper diacritics.
- Example sentences: age-appropriate, simple, natural; the context should point clearly to the target word (avoid sentences where a synonym fits equally well).
- Distractors: exactly 3, same part of speech, similar difficulty, never synonyms.`;

export function makeClient(apiKey: string) {
  return new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 2 });
}

export async function testApiKey(apiKey: string, model: string): Promise<string> {
  const client = makeClient(apiKey);
  const res = await client.messages.create({
    model,
    max_tokens: 64,
    output_config: { effort: 'low' },
    messages: [{ role: 'user', content: 'Reply with just: OK' }],
  });
  const text = res.content.find((b) => b.type === 'text');
  return text && text.type === 'text' ? text.text.trim() : 'OK';
}

export async function claudeEnrichChunk(client: Anthropic, model: string, payload: string): Promise<z.infer<typeof EnrichedList>> {
  const res = await client.messages.parse({
    model,
    max_tokens: 16000,
    system: SYSTEM,
    output_config: { effort: 'low', format: zodOutputFormat(EnrichedList) },
    messages: [{ role: 'user', content: payload }],
  });
  if (res.stop_reason === 'refusal') throw new Error('Claude từ chối yêu cầu này.');
  if (!res.parsed_output) throw new Error('Claude trả về dữ liệu không đúng định dạng.');
  return res.parsed_output;
}


/** Use Claude to pull vocabulary items out of messy raw document text (better than regex for free-form docs). */
export async function extractWithClaude(text: string, apiKey: string, model: string): Promise<{ word: string; pos: string; meaning: string }[]> {
  const client = makeClient(apiKey);
  const Extracted = z.object({
    words: z.array(
      z.object({
        word: z.string(),
        pos: z.string().describe('part of speech if present in the text, else empty string'),
        meaning: z.string().describe('Vietnamese meaning if present in the text, else empty string'),
      }),
    ),
  });
  const pieces = chunk(text.split('\n'), 120).map((l) => l.join('\n'));
  const out: { word: string; pos: string; meaning: string }[] = [];
  for (const piece of pieces) {
    const res = await client.messages.parse({
      model,
      max_tokens: 16000,
      system: 'You extract English vocabulary items (headwords) from Vietnamese teachers’ documents. Ignore grammar explanations, exercises and instructions. Keep the order of appearance.',
      output_config: { effort: 'low', format: zodOutputFormat(Extracted) },
      messages: [{ role: 'user', content: `Extract every vocabulary item from this document text:\n\n${piece}` }],
    });
    if (res.stop_reason === 'refusal' || !res.parsed_output) continue;
    for (const w of res.parsed_output.words) {
      if (!w.word.trim()) continue;
      out.push({ word: w.word.trim(), pos: w.pos, meaning: w.meaning.trim() });
    }
  }
  return out;
}

