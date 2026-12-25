/**
 * The intended sense of each Oxford 3000 word (part of speech + optional hint),
 * read from pos.json. Words outside the list have no constraint.
 */
import posData from './pos.json';

export interface WordSense {
  pos: string;
  hint?: string;
}

const SENSES = new Map<string, WordSense>(
  Object.entries(posData as Record<string, WordSense>).map(([w, s]) => [w.toLowerCase(), s])
);

export function getWordSense(word: string): WordSense | undefined {
  return SENSES.get(word.trim().toLowerCase());
}

/** Bump when the explanation prompt changes, so cached ones are regenerated. */
const PROMPT_VERSION = 'v2';

/** Stored with cached explanations, so one made for another sense or by an
 * older prompt is regenerated. */
export function getSenseKey(word: string): string {
  const s = getWordSense(word);
  return s ? `${PROMPT_VERSION}|${s.pos}|${s.hint ?? ''}` : PROMPT_VERSION;
}

export function senseRules(word: string): string {
  const s = getWordSense(word);
  if (!s) return '';
  return `
Intended sense (from the Oxford 3000 list), mandatory:
- Part of speech: ${s.pos}${s.hint ? `\n- Meaning: ${s.hint}` : ''}
- Teach ONE meaning only. If several parts of speech are listed, use the first one.${s.hint ? '' : ' Choose the most common everyday meaning for that part of speech.'}
- The definition, Arabic translation, both examples, their translations and the tip must all use that same meaning. Never mention other meanings.
`;
}
