/**
 * Practice stage — generates exercises locally from data already fetched during
 * the Learn stage (word.definition / arabicTranslation / examples, cached via
 * saveWordExplanation). No extra Gemini calls needed.
 *
 * Two modes:
 *  - "basic" (default now): word-recognition only. Meaning, matching, listening,
 *    spelling and dictation. No fill-in-the-blank and no sentence reordering.
 *  - "classic": the previous mix that also includes fill-blank and reorder.
 *    Kept for later, when the advanced stage is enabled.
 */

import type { Word } from './database';

export type PracticeExerciseType =
  | 'choose-meaning'
  | 'match'
  | 'listen-choose'
  | 'spelling'
  | 'listen-type'
  | 'fill-blank'
  | 'reorder';

export type PracticeMode = 'basic' | 'classic';

export interface PracticeExercise {
  id: string;
  type: PracticeExerciseType;
  wordId: string;
  word: string;
  prompt: string;
  options?: string[];
  tokens?: string[];
  correctAnswer: string;
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function normalize(s: string): string {
  return s.trim().toLowerCase().replace(/[.,!?"']/g, '');
}

/** A word is "practice-ready" if the Learn stage successfully cached an
 * explanation for it (translation + at least one example sentence). */
export function isPracticeReady(word: Word): boolean {
  return !!word.arabicTranslation && word.examples.length > 0;
}

function pickDistractors(pool: Word[], exclude: Word, count: number): string[] {
  const candidates = pool.filter((w) => w.id !== exclude.id && w.arabicTranslation);
  return shuffle(candidates)
    .slice(0, count)
    .map((w) => w.arabicTranslation as string);
}

// ─── Word-recognition exercises ───────────────────────────────────────────────

function buildChooseMeaning(word: Word, pool: Word[]): PracticeExercise | null {
  if (!word.arabicTranslation) return null;
  const distractors = pickDistractors(pool, word, 3);
  if (distractors.length < 3) return null;
  return {
    id: `${word.id}-choose-meaning`,
    type: 'choose-meaning',
    wordId: word.id,
    word: word.word,
    prompt: word.word,
    options: shuffle([word.arabicTranslation, ...distractors]),
    correctAnswer: word.arabicTranslation,
  };
}

function buildMatch(word: Word, pool: Word[]): PracticeExercise | null {
  // Reversed direction from choose-meaning: Arabic → English, for variety.
  if (!word.arabicTranslation) return null;
  const distractors = shuffle(pool.filter((w) => w.id !== word.id)).slice(0, 3).map((w) => w.word);
  if (distractors.length < 3) return null;
  return {
    id: `${word.id}-match`,
    type: 'match',
    wordId: word.id,
    word: word.word,
    prompt: word.arabicTranslation,
    options: shuffle([word.word, ...distractors]),
    correctAnswer: word.word,
  };
}

/** Listen, then pick the Arabic meaning. The word is only spoken, not shown. */
function buildListenChoose(word: Word, pool: Word[]): PracticeExercise | null {
  if (!word.arabicTranslation) return null;
  const distractors = pickDistractors(pool, word, 3);
  if (distractors.length < 3) return null;
  return {
    id: `${word.id}-listen-choose`,
    type: 'listen-choose',
    wordId: word.id,
    word: word.word,
    prompt: '',
    options: shuffle([word.arabicTranslation, ...distractors]),
    correctAnswer: word.arabicTranslation,
  };
}

/** Misspellings made locally: swapped letters, a dropped letter, or a changed vowel. */
function misspellings(word: string): string[] {
  const out = new Set<string>();
  for (let i = 0; i < word.length - 1; i++) {
    out.add(word.slice(0, i) + word[i + 1] + word[i] + word.slice(i + 2));
  }
  for (let i = 0; i < word.length; i++) {
    out.add(word.slice(0, i) + word.slice(i + 1));
  }
  for (let i = 0; i < word.length; i++) {
    if ('aeiou'.includes(word[i])) {
      const swap = word[i] === 'a' ? 'e' : 'a';
      out.add(word.slice(0, i) + swap + word.slice(i + 1));
    }
  }
  out.delete(word);
  return shuffle([...out].filter((s) => s.trim().length >= 2 && /^[a-z' -]+$/i.test(s)));
}

/** Shows the Arabic meaning; the user picks the correct English spelling. */
function buildSpelling(word: Word): PracticeExercise | null {
  if (!word.arabicTranslation) return null;
  const wrong = misspellings(word.word).slice(0, 3);
  if (wrong.length < 3) return null;
  return {
    id: `${word.id}-spelling`,
    type: 'spelling',
    wordId: word.id,
    word: word.word,
    prompt: word.arabicTranslation,
    options: shuffle([word.word, ...wrong]),
    correctAnswer: word.word,
  };
}

/** Listen, then type the word. */
function buildListenType(word: Word): PracticeExercise | null {
  if (!word.arabicTranslation) return null;
  return {
    id: `${word.id}-listen-type`,
    type: 'listen-type',
    wordId: word.id,
    word: word.word,
    prompt: '',
    correctAnswer: word.word,
  };
}

// ─── Classic exercises (kept for the advanced stage) ──────────────────────────

function buildFillBlank(word: Word): PracticeExercise | null {
  const example = word.examples.find((ex) =>
    new RegExp(`\\b${word.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(ex)
  );
  if (!example) return null;
  const blanked = example.replace(
    new RegExp(`\\b${word.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i'),
    '____'
  );
  return {
    id: `${word.id}-fill-blank`,
    type: 'fill-blank',
    wordId: word.id,
    word: word.word,
    prompt: blanked,
    correctAnswer: word.word,
  };
}

function buildReorder(word: Word): PracticeExercise | null {
  const example = word.examples[0];
  if (!example) return null;
  const words = example.split(/\s+/).filter(Boolean);
  if (words.length < 3) return null;
  return {
    id: `${word.id}-reorder`,
    type: 'reorder',
    wordId: word.id,
    word: word.word,
    prompt: 'رتب الكلمات لتكوين جملة صحيحة',
    tokens: shuffle(words),
    correctAnswer: words.join(' '),
  };
}

// ─── Set builder ──────────────────────────────────────────────────────────────

const BASIC_ORDER: PracticeExerciseType[] = [
  'choose-meaning',
  'listen-choose',
  'spelling',
  'listen-type',
  'match',
];

const CLASSIC_ORDER: PracticeExerciseType[] = ['choose-meaning', 'reorder', 'fill-blank', 'match'];

function buildOfType(type: PracticeExerciseType, word: Word, pool: Word[]): PracticeExercise | null {
  switch (type) {
    case 'choose-meaning': return buildChooseMeaning(word, pool);
    case 'match': return buildMatch(word, pool);
    case 'listen-choose': return buildListenChoose(word, pool);
    case 'spelling': return buildSpelling(word);
    case 'listen-type': return buildListenType(word);
    case 'fill-blank': return buildFillBlank(word);
    case 'reorder': return buildReorder(word);
  }
}

/** Builds one exercise per word, cycling through the types of the chosen mode
 * so the set feels varied. When the preferred type can't be built for a word,
 * it falls back to choose-meaning, then match (both always available for basic). */
export function buildPracticeSet(words: Word[], mode: PracticeMode = 'basic'): PracticeExercise[] {
  const readyWords = words.filter(isPracticeReady);
  const order = mode === 'basic' ? BASIC_ORDER : CLASSIC_ORDER;
  const exercises: PracticeExercise[] = [];

  readyWords.forEach((word, i) => {
    const preferred = order[i % order.length];
    let exercise = buildOfType(preferred, word, readyWords);
    if (!exercise) exercise = buildChooseMeaning(word, readyWords);
    if (!exercise) exercise = buildMatch(word, readyWords);
    if (exercise) exercises.push(exercise);
  });

  return shuffle(exercises);
}

/** Checks a user's answer for a given exercise. */
export function checkAnswer(exercise: PracticeExercise, userAnswer: string): boolean {
  return normalize(userAnswer) === normalize(exercise.correctAnswer);
}

/** Words that couldn't get a local exercise (missing cached explanation). */
export function wordsNeedingAiFallback(words: Word[]): Word[] {
  return words.filter((w) => !isPracticeReady(w));
}
