/**
 * Nabih Recall — independent spaced-repetition system built on FSRS (ts-fsrs).
 *
 * - Local SQLite storage. The only network call is the optional "new sentence"
 *   button of the Recall screen (Gemini); its sentences are kept in their own
 *   table (recall_examples) and never touch the lesson sentences.
 * - The only review system.
 * - One row per word (deduplicated by lower-cased English word). Meanings and
 *   learning contexts are merged into the same row instead of duplicating it.
 * - The FSRS card is stored as JSON, so the table does not depend on the
 *   exact ts-fsrs version's card fields.
 */

import { createEmptyCard, fsrs, generatorParameters, Rating, type Card } from 'ts-fsrs';
import { getDb } from './database';

const scheduler = fsrs(generatorParameters({ enable_fuzz: true }));

export const RECALL_GRADES = [Rating.Again, Rating.Hard, Rating.Good, Rating.Easy] as const;
export type RecallGrade = (typeof RECALL_GRADES)[number];

export interface RecallEntry {
  wordKey: string;
  word: string;
  wordId: string | null;
  meaning: string | null;
  contexts: string[];
  card: Card;
  dueAt: string;
}

// ─── Schema (created lazily, once, without touching initDatabase) ─────────────

let schemaPromise: Promise<void> | null = null;

export function ensureRecallSchema(): Promise<void> {
  if (!schemaPromise) {
    schemaPromise = getDb()
      .execAsync(`
        CREATE TABLE IF NOT EXISTS recall_cards (
          word_key TEXT PRIMARY KEY,
          word TEXT NOT NULL,
          word_id TEXT,
          meaning TEXT,
          contexts TEXT NOT NULL DEFAULT '[]',
          card_json TEXT NOT NULL,
          due_at TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_recall_cards_due ON recall_cards (due_at);

        CREATE TABLE IF NOT EXISTS recall_logs (
          id TEXT PRIMARY KEY,
          word_key TEXT NOT NULL,
          rating INTEGER NOT NULL,
          reviewed_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_recall_logs_word ON recall_logs (word_key, reviewed_at);

        CREATE TABLE IF NOT EXISTS recall_examples (
          word_key TEXT PRIMARY KEY,
          examples TEXT NOT NULL,
          example_translations TEXT NOT NULL DEFAULT '[]',
          updated_at TEXT NOT NULL
        );
      `)
      .catch((e) => {
        schemaPromise = null; // allow a retry on the next call
        throw e;
      });
  }
  return schemaPromise;
}

// ─── Card (de)serialization ───────────────────────────────────────────────────

function reviveCard(json: string): Card {
  const raw = JSON.parse(json);
  return {
    ...raw,
    due: new Date(raw.due),
    last_review: raw.last_review ? new Date(raw.last_review) : undefined,
  } as Card;
}

function parseContexts(json: string | null): string[] {
  try {
    const v = json ? JSON.parse(json) : [];
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function recallWordKey(word: string): string {
  return word.trim().toLowerCase();
}

type Row = {
  word_key: string; word: string; word_id: string | null; meaning: string | null;
  contexts: string; card_json: string; due_at: string;
};

function rowToEntry(r: Row): RecallEntry {
  return {
    wordKey: r.word_key, word: r.word, wordId: r.word_id, meaning: r.meaning,
    contexts: parseContexts(r.contexts), card: reviveCard(r.card_json), dueAt: r.due_at,
  };
}

// ─── Enrollment ───────────────────────────────────────────────────────────────

/** Adds a target word to Nabih Recall. Safe to call many times: a word that is
 * already enrolled keeps its FSRS progress; only its meaning/context list is
 * enriched. Never throws (enrollment must not break the lesson flow). */
export async function enrollRecallWord(input: {
  word: string;
  wordId?: string | null;
  meaning?: string | null;
  context?: string | null;
}): Promise<void> {
  try {
    await ensureRecallSchema();
    const db = getDb();
    const key = recallWordKey(input.word);
    if (!key) return;

    const existing = await db.getFirstAsync<Row>('SELECT * FROM recall_cards WHERE word_key = ?', [key]);
    if (!existing) {
      const now = new Date();
      const card = createEmptyCard(now);
      await db.runAsync(
        `INSERT OR IGNORE INTO recall_cards
           (word_key, word, word_id, meaning, contexts, card_json, due_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          key, input.word.trim(), input.wordId ?? null, input.meaning ?? null,
          JSON.stringify(input.context ? [input.context] : []),
          JSON.stringify(card), card.due.toISOString(), now.toISOString(),
        ]
      );
      return;
    }

    // Already enrolled: merge extra context / fill a missing meaning only.
    const contexts = parseContexts(existing.contexts);
    const addContext = !!input.context && !contexts.includes(input.context);
    const fillMeaning = !existing.meaning && !!input.meaning;
    if (addContext || fillMeaning) {
      if (addContext) contexts.push(input.context as string);
      await db.runAsync(
        'UPDATE recall_cards SET contexts = ?, meaning = COALESCE(meaning, ?) WHERE word_key = ?',
        [JSON.stringify(contexts), input.meaning ?? null, key]
      );
    }
  } catch {
    // Recall is a bonus layer: never interrupt learning because of it.
  }
}

// ─── Queries ──────────────────────────────────────────────────────────────────

export async function getDueRecallEntries(limit = 30): Promise<RecallEntry[]> {
  await ensureRecallSchema();
  const rows = await getDb().getAllAsync<Row>(
    'SELECT * FROM recall_cards WHERE due_at <= ? ORDER BY due_at ASC LIMIT ?',
    [new Date().toISOString(), limit]
  );
  return rows.map(rowToEntry);
}

/** Enrolls words finished in lessons that have no Recall card yet (for example
 * those learned before Recall existed). Existing cards are left untouched. */
export async function syncLearnedWords(): Promise<void> {
  await ensureRecallSchema();
  const rows = await getDb().getAllAsync<{
    id: string; word: string; arabic_translation: string | null; module_id: string;
  }>(
    `SELECT id, word, arabic_translation, module_id FROM words
     WHERE lifecycle_stage IN ('learned', 'mastered')
       AND lower(trim(word)) NOT IN (SELECT word_key FROM recall_cards)`
  );
  for (const r of rows) {
    await enrollRecallWord({ word: r.word, wordId: r.id, meaning: r.arabic_translation, context: r.module_id });
  }
}

/** Cards grouped by the answer given in their latest review. */
export interface RecallStats {
  dueCount: number;
  totalCount: number;
  newCount: number;
  byGrade: Record<RecallGrade, number>;
}

export async function getRecallStats(): Promise<RecallStats> {
  await ensureRecallSchema();
  const db = getDb();
  const due = await db.getFirstAsync<{ c: number }>(
    'SELECT COUNT(*) AS c FROM recall_cards WHERE due_at <= ?',
    [new Date().toISOString()]
  );
  const total = await db.getFirstAsync<{ c: number }>('SELECT COUNT(*) AS c FROM recall_cards');
  const rows = await db.getAllAsync<{ rating: RecallGrade; c: number }>(
    `SELECT l.rating AS rating, COUNT(*) AS c
     FROM recall_cards k
     JOIN recall_logs l ON l.id = (
       SELECT id FROM recall_logs WHERE word_key = k.word_key ORDER BY reviewed_at DESC LIMIT 1
     )
     GROUP BY l.rating`
  );
  const byGrade = { [Rating.Again]: 0, [Rating.Hard]: 0, [Rating.Good]: 0, [Rating.Easy]: 0 } as Record<RecallGrade, number>;
  for (const r of rows) byGrade[r.rating] = r.c;
  const totalCount = total?.c ?? 0;
  const reviewed = rows.reduce((sum, r) => sum + r.c, 0);
  return { dueCount: due?.c ?? 0, totalCount, newCount: totalCount - reviewed, byGrade };
}

// ─── Recall-only example sentences ────────────────────────────────────────────
// Sentences fetched from the Recall screen are stored here, separately from the
// lesson sentences (words.explanation_cache). Regenerating in Recall never
// changes the lessons, and regenerating in a lesson never changes Recall once
// it has its own sentences.

export interface RecallExamples {
  examples: string[];
  exampleTranslations: string[];
}

function parseStringArray(json: string | null): string[] {
  try {
    const v = json ? JSON.parse(json) : [];
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export async function getRecallExamples(wordKey: string): Promise<RecallExamples | null> {
  await ensureRecallSchema();
  const row = await getDb().getFirstAsync<{ examples: string; example_translations: string }>(
    'SELECT examples, example_translations FROM recall_examples WHERE word_key = ?',
    [wordKey]
  );
  if (!row) return null;
  const examples = parseStringArray(row.examples);
  if (examples.length === 0) return null;
  return { examples, exampleTranslations: parseStringArray(row.example_translations) };
}

export async function saveRecallExamples(wordKey: string, data: RecallExamples): Promise<void> {
  await ensureRecallSchema();
  await getDb().runAsync(
    `INSERT OR REPLACE INTO recall_examples (word_key, examples, example_translations, updated_at)
     VALUES (?, ?, ?, ?)`,
    [wordKey, JSON.stringify(data.examples), JSON.stringify(data.exampleTranslations), new Date().toISOString()]
  );
}

// ─── Scheduling ───────────────────────────────────────────────────────────────

/** Next due date for each of the 4 answers (used to label the buttons). */
export function previewRecall(card: Card, now = new Date()): Record<RecallGrade, Date> {
  const log = scheduler.repeat(card, now);
  return {
    [Rating.Again]: log[Rating.Again].card.due,
    [Rating.Hard]: log[Rating.Hard].card.due,
    [Rating.Good]: log[Rating.Good].card.due,
    [Rating.Easy]: log[Rating.Easy].card.due,
  } as Record<RecallGrade, Date>;
}

/** Applies the user's answer with FSRS, saves the new card and logs the review. */
export async function reviewRecallEntry(
  entry: RecallEntry,
  grade: RecallGrade
): Promise<{ card: Card; dueAt: string }> {
  await ensureRecallSchema();
  const db = getDb();
  const now = new Date();
  const { card } = scheduler.next(entry.card, now, grade);
  const dueAt = card.due.toISOString();

  await db.runAsync(
    'UPDATE recall_cards SET card_json = ?, due_at = ? WHERE word_key = ?',
    [JSON.stringify(card), dueAt, entry.wordKey]
  );
  await db.runAsync(
    'INSERT INTO recall_logs (id, word_key, rating, reviewed_at) VALUES (?, ?, ?, ?)',
    [now.getTime().toString() + Math.random().toString(36).slice(2, 9), entry.wordKey, grade, now.toISOString()]
  );
  return { card, dueAt };
}

/** Short Arabic label for "when will I see this again", e.g. "10 د", "3 أيام". */
export function formatRecallInterval(due: Date, now = new Date()): string {
  const mins = Math.max(1, Math.round((due.getTime() - now.getTime()) / 60000));
  if (mins < 60) return `${mins} د`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} س`;
  const days = Math.round(hours / 24);
  if (days < 30) return days === 1 ? 'يوم' : days === 2 ? 'يومان' : `${days} أيام`;
  const months = Math.round(days / 30);
  return months === 1 ? 'شهر' : months === 2 ? 'شهران' : `${months} أشهر`;
}

// ─── Cloud backup / restore ──────────────────────────────────────────────────

export interface RecallBackupData {
  cards: Array<{ word_key: string; word: string; word_id: string | null; meaning: string | null; contexts: string; card_json: string; due_at: string; created_at: string }>;
  logs: Array<{ id: string; word_key: string; rating: number; reviewed_at: string }>;
  examples: Array<{ word_key: string; examples: string; example_translations: string; updated_at: string }>;
}

/** Export the complete Recall state without changing local data. */
export async function exportRecallBackupData(): Promise<RecallBackupData> {
  await ensureRecallSchema();
  const db = getDb();
  const [cards, logs, examples] = await Promise.all([
    db.getAllAsync<RecallBackupData['cards'][number]>('SELECT word_key, word, word_id, meaning, contexts, card_json, due_at, created_at FROM recall_cards'),
    db.getAllAsync<RecallBackupData['logs'][number]>('SELECT id, word_key, rating, reviewed_at FROM recall_logs'),
    db.getAllAsync<RecallBackupData['examples'][number]>('SELECT word_key, examples, example_translations, updated_at FROM recall_examples'),
  ]);
  return { cards, logs, examples };
}

/** Merge a cloud snapshot into SQLite. Existing local rows always win conflicts. */
export async function mergeRecallBackupData(data: Partial<RecallBackupData>): Promise<void> {
  await ensureRecallSchema();
  const db = getDb();
  await db.withTransactionAsync(async () => {
    for (const r of Array.isArray(data.cards) ? data.cards : []) {
      if (!r || typeof r.word_key !== 'string' || typeof r.word !== 'string'
        || typeof r.contexts !== 'string' || typeof r.card_json !== 'string'
        || typeof r.due_at !== 'string' || typeof r.created_at !== 'string') continue;
      const local = await db.getFirstAsync<{ card_json: string }>(
        'SELECT card_json FROM recall_cards WHERE word_key = ?', [r.word_key]
      );
      let useIncoming = !local;
      if (local) {
        try {
          const localCard = JSON.parse(local.card_json);
          const incomingCard = JSON.parse(r.card_json);
          const localReview = Date.parse(String(localCard.last_review ?? ''));
          const incomingReview = Date.parse(String(incomingCard.last_review ?? ''));
          useIncoming = Number.isFinite(incomingReview) && (!Number.isFinite(localReview) || incomingReview > localReview);
        } catch { useIncoming = false; }
      }
      if (useIncoming) {
        await db.runAsync(
          `INSERT OR REPLACE INTO recall_cards
            (word_key, word, word_id, meaning, contexts, card_json, due_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [r.word_key, r.word, typeof r.word_id === 'string' ? r.word_id : null,
            typeof r.meaning === 'string' ? r.meaning : null, r.contexts, r.card_json, r.due_at, r.created_at]
        );
      } else {
        await db.runAsync(
          'UPDATE recall_cards SET word_id = COALESCE(word_id, ?), meaning = COALESCE(meaning, ?) WHERE word_key = ?',
          [typeof r.word_id === 'string' ? r.word_id : null, typeof r.meaning === 'string' ? r.meaning : null, r.word_key]
        );
      }
    }
    for (const r of Array.isArray(data.logs) ? data.logs : []) {
      if (!r || typeof r.id !== 'string' || typeof r.word_key !== 'string'
        || !Number.isInteger(r.rating) || typeof r.reviewed_at !== 'string') continue;
      await db.runAsync(
        'INSERT OR IGNORE INTO recall_logs (id, word_key, rating, reviewed_at) VALUES (?, ?, ?, ?)',
        [r.id, r.word_key, r.rating, r.reviewed_at]
      );
    }
    for (const r of Array.isArray(data.examples) ? data.examples : []) {
      if (!r || typeof r.word_key !== 'string' || typeof r.examples !== 'string'
        || typeof r.example_translations !== 'string' || typeof r.updated_at !== 'string') continue;
      const local = await db.getFirstAsync<{ updated_at: string }>(
        'SELECT updated_at FROM recall_examples WHERE word_key = ?', [r.word_key]
      );
      if (!local || Date.parse(r.updated_at) > Date.parse(local.updated_at)) {
        await db.runAsync(
          `INSERT OR REPLACE INTO recall_examples (word_key, examples, example_translations, updated_at)
           VALUES (?, ?, ?, ?)`,
          [r.word_key, r.examples, r.example_translations, r.updated_at]
        );
      }
    }
  });
}
