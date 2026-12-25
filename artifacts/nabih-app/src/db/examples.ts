/**
 * Human-written English sentences from Tatoeba (CC BY 2.0 FR), up to 10 per
 * Oxford 3000 word, keyed exactly like oxford3000.ts. Some use another sense of
 * the word or dated English, so Gemini checks them before they are shown.
 */
import data from './oxford_examples.json';

export const TATOEBA_CREDIT = 'مصدر الجمل: Tatoeba — رخصة CC BY 2.0 FR';

const EXAMPLES = new Map<string, string[]>(
  Object.entries(data as Record<string, string[]>).map(([w, s]) => [w.toLowerCase(), s])
);

export function sentenceKey(sentence: string): string {
  return sentence.trim().toLowerCase();
}

function sentencesFor(word: string): string[] {
  return EXAMPLES.get(word.trim().toLowerCase()) ?? [];
}

/** The word's sentences that are not in `avoid`, in file order. */
export function getUnseenExamples(word: string, avoid: string[]): string[] {
  const seen = new Set(avoid.map(sentenceKey));
  return sentencesFor(word).filter((s) => !seen.has(sentenceKey(s)));
}

/** True when at least one of the displayed sentences comes from Tatoeba. */
export function hasTatoebaExample(word: string, shown: string[]): boolean {
  const all = new Set(sentencesFor(word).map(sentenceKey));
  return shown.some((s) => all.has(sentenceKey(s)));
}
