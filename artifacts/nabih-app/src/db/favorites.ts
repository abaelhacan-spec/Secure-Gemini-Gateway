/**
 * المفضلة — words the student starred. Kept in its own table, so lessons,
 * Recall and the words table are never changed by starring.
 */
import { getDb } from './database';

export interface Favorite {
  wordId: string;
  word: string;
  moduleId: string;
  addedAt: string;
  arabicTranslation: string | null;
  definition: string | null;
}

let schemaPromise: Promise<void> | null = null;

function ensureSchema(): Promise<void> {
  if (!schemaPromise) {
    schemaPromise = getDb()
      .execAsync(`
        CREATE TABLE IF NOT EXISTS favorites (
          word_id TEXT PRIMARY KEY,
          word TEXT NOT NULL,
          module_id TEXT NOT NULL,
          added_at TEXT NOT NULL
        );
      `)
      .then(() => undefined)
      .catch((e) => {
        schemaPromise = null; // allow a retry on the next call
        throw e;
      });
  }
  return schemaPromise as Promise<void>;
}

/** Newest first. */
export async function getFavorites(): Promise<Favorite[]> {
  await ensureSchema();
  const rows = await getDb().getAllAsync<{
    word_id: string; word: string; module_id: string; added_at: string;
    arabic_translation: string | null; definition: string | null;
  }>(
    `SELECT f.word_id, f.word, f.module_id, f.added_at, w.arabic_translation, w.definition
     FROM favorites f LEFT JOIN words w ON w.id = f.word_id
     ORDER BY f.added_at DESC`
  );
  return rows.map((r) => ({
    wordId: r.word_id, word: r.word, moduleId: r.module_id, addedAt: r.added_at,
    arabicTranslation: r.arabic_translation, definition: r.definition,
  }));
}

/** Does nothing if the word is already a favorite. */
export async function addFavorite(wordId: string, word: string, moduleId: string, addedAt?: string): Promise<void> {
  await ensureSchema();
  await getDb().runAsync(
    'INSERT OR IGNORE INTO favorites (word_id, word, module_id, added_at) VALUES (?, ?, ?, ?)',
    [wordId, word, moduleId, addedAt ?? new Date().toISOString()]
  );
}

export async function removeFavorite(wordId: string): Promise<void> {
  await ensureSchema();
  await getDb().runAsync('DELETE FROM favorites WHERE word_id = ?', [wordId]);
}
