/**
 * Manual cloud backup / restore (Google sign-in + Firestore).
 *
 * What is saved (deliberately small, not a full copy of the app state):
 *  - usage days and completed lessons  → keep the weekly unlock progress
 *  - streak (days in a row + last session date)
 *  - the AI explanation of each word (definition, translation, examples…)
 *    → so examples are not regenerated with Gemini after a reinstall
 *  - favorite (starred) words
 *
 * Layout in Firestore (one tiny tree per signed-in user):
 *  users/{uid}                     → meta document (progress + streak)
 *  users/{uid}/lessons/{moduleId}  → words of one lesson (keeps each document
 *                                    far below Firestore's 1 MB limit)
 *
 * Safety: BOTH directions are merges, never overwrites.
 *  - Restore only adds: union of days/lessons, examples only for words that
 *    have none locally, streak from whichever side is more recent.
 *  - Backup first merges with what is already in the cloud, so tapping
 *    "Backup" on a fresh install can never wipe a richer cloud copy.
 *  Nothing runs automatically; everything happens on an explicit tap.
 */

import { GoogleSignin } from '@react-native-google-signin/google-signin';
import {
  GoogleAuthProvider, signInWithCredential, type User,
} from 'firebase/auth';
import {
  collection, doc, getDoc, getDocs, setDoc, writeBatch,
} from 'firebase/firestore';
import { getDb, getUserProfile, updateUserProfile } from '@/src/db/database';
import { exportLessonProgress, mergeLessonProgress } from '@/src/db/lessons';
import { addFavorite, getFavorites } from '@/src/db/favorites';
import { exportRecallBackupData, mergeRecallBackupData, type RecallBackupData } from '@/src/db/recall';
import { GOOGLE_WEB_CLIENT_ID, getFirebase, isCloudConfigured } from './firebase';

const BACKUP_VERSION = 2;

const RECALL_COLLECTIONS = ['recall_cards', 'recall_logs', 'recall_examples'] as const;
type RecallCollection = typeof RECALL_COLLECTIONS[number];

function recallDocId(collectionName: RecallCollection, row: Record<string, unknown>): string {
  const key = collectionName === 'recall_logs' ? row.id : row.word_key;
  return encodeURIComponent(String(key));
}

function isRecallCollection(value: string): value is RecallCollection {
  return (RECALL_COLLECTIONS as readonly string[]).includes(value);
}


export class CloudCancelledError extends Error {
  constructor() { super('cancelled'); }
}
export class CloudNotConfiguredError extends Error {
  constructor() { super('not-configured'); }
}

export interface BackupSummary {
  usageDays: number;
  completedLessons: number;
  words: number;
  streakDays: number;
}

interface WordRow { id: string; w: string; m: string; c: string }

interface MetaDoc {
  v?: number;
  usageDays?: unknown;
  completed?: unknown;
  streakDays?: unknown;
  lastSessionDate?: unknown;
  favorites?: unknown;
  updatedAt?: string;
}

interface FavoriteRow { id: string; w: string; m: string; at: string }

function cleanFavorites(x: unknown): FavoriteRow[] {
  return Array.isArray(x)
    ? x.filter((f: any): f is FavoriteRow => !!f && typeof f.id === 'string' && typeof f.w === 'string'
        && typeof f.m === 'string' && typeof f.at === 'string')
    : [];
}

// ─── Sign-in ──────────────────────────────────────────────────────────────────

let googleConfigured = false;

async function ensureSignedIn(): Promise<User> {
  if (!isCloudConfigured()) throw new CloudNotConfiguredError();
  const { auth } = getFirebase();
  if (auth.currentUser) return auth.currentUser;

  if (!googleConfigured) {
    GoogleSignin.configure({ webClientId: GOOGLE_WEB_CLIENT_ID });
    googleConfigured = true;
  }
  await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
  // Result shape differs between library versions: { data: { idToken } } or { idToken }.
  const res: any = await GoogleSignin.signIn();
  if (res?.type === 'cancelled') throw new CloudCancelledError();
  const idToken: string | undefined = res?.data?.idToken ?? res?.idToken;
  if (!idToken) throw new CloudCancelledError();

  const cred = await signInWithCredential(auth, GoogleAuthProvider.credential(idToken));
  return cred.user;
}

// ─── Local readers ────────────────────────────────────────────────────────────

async function readLocalWords(): Promise<WordRow[]> {
  const rows = await getDb().getAllAsync<{
    id: string; word: string; module_id: string; explanation_cache: string;
  }>('SELECT id, word, module_id, explanation_cache FROM words WHERE explanation_cache IS NOT NULL');
  return rows.map((r) => ({ id: r.id, w: r.word, m: r.module_id, c: r.explanation_cache }));
}

function groupByModule(words: WordRow[]): Map<string, Map<string, WordRow>> {
  const out = new Map<string, Map<string, WordRow>>();
  for (const w of words) {
    if (!out.has(w.m)) out.set(w.m, new Map());
    out.get(w.m)!.set(w.id, w);
  }
  return out;
}

function isWordRow(x: any): x is WordRow {
  return !!x && typeof x.id === 'string' && typeof x.w === 'string'
    && typeof x.m === 'string' && typeof x.c === 'string';
}

function pickProfile(
  a: { streakDays: number; lastSessionDate: string | null },
  b: { streakDays: number; lastSessionDate: string | null }
) {
  if (!a.lastSessionDate) return b;
  if (!b.lastSessionDate) return a;
  if (a.lastSessionDate !== b.lastSessionDate) return a.lastSessionDate > b.lastSessionDate ? a : b;
  return a.streakDays >= b.streakDays ? a : b;
}

function cleanProfile(streak: unknown, last: unknown) {
  return {
    streakDays: Number.isInteger(streak) && (streak as number) >= 0 ? (streak as number) : 0,
    lastSessionDate: typeof last === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(last) ? last : null,
  };
}

// ─── Backup ───────────────────────────────────────────────────────────────────

export async function backupToCloud(): Promise<BackupSummary> {
  const user = await ensureSignedIn();
  const { firestore } = getFirebase();
  const userRef = doc(firestore, 'users', user.uid);

  // 1) What is already in the cloud (so we merge instead of overwriting).
  const cloudMeta = ((await getDoc(userRef)).data() ?? {}) as MetaDoc;

  // 2) Local state.
  const progress = await exportLessonProgress();
  const profile = await getUserProfile();
  const localProfile = { streakDays: profile?.streakDays ?? 0, lastSessionDate: profile?.lastSessionDate ?? null };
  const words = await readLocalWords();

  // Recall: keep each row in its own document to avoid Firestore's 1 MB limit.
  const recall = await exportRecallBackupData();
  const recallGroups: Record<RecallCollection, Record<string, unknown>[]> = {
    recall_cards: recall.cards,
    recall_logs: recall.logs,
    recall_examples: recall.examples,
  };
  let recallBatch = writeBatch(firestore);
  let recallOps = 0;
  for (const collectionName of RECALL_COLLECTIONS) {
    for (const row of recallGroups[collectionName]) {
      const rowId = recallDocId(collectionName, row);
      const rowRef = doc(firestore, 'users', user.uid, 'recall', collectionName, 'items', rowId);
      const cloudRow = (await getDoc(rowRef)).data() as Record<string, unknown> | undefined;
      let selected = row;
      if (cloudRow) {
        if (collectionName === 'recall_cards') {
          // FSRS card progress is determined by the most recent review timestamp.
          const localCard = (() => { try { return JSON.parse(String(row.card_json)); } catch { return {}; } })();
          const cloudCard = (() => { try { return JSON.parse(String(cloudRow.card_json)); } catch { return {}; } })();
          const localReview = Date.parse(String(localCard.last_review ?? ''));
          const cloudReview = Date.parse(String(cloudCard.last_review ?? ''));
          if (Number.isFinite(cloudReview) && (!Number.isFinite(localReview) || cloudReview > localReview)) selected = cloudRow;
        } else if (collectionName === 'recall_examples') {
          const localUpdated = Date.parse(String(row.updated_at ?? ''));
          const cloudUpdated = Date.parse(String(cloudRow.updated_at ?? ''));
          if (Number.isFinite(cloudUpdated) && (!Number.isFinite(localUpdated) || cloudUpdated > localUpdated)) selected = cloudRow;
        } else {
          selected = { ...cloudRow, ...row };
        }
      }
      recallBatch.set(rowRef, selected);
      if (++recallOps >= 400) {
        await recallBatch.commit();
        recallBatch = writeBatch(firestore);
        recallOps = 0;
      }
    }
  }
  if (recallOps > 0) await recallBatch.commit();

  // 3) Union for days / lessons, most recent side for the streak.
  const days = Array.from(new Set([
    ...progress.usageDays,
    ...(Array.isArray(cloudMeta.usageDays) ? cloudMeta.usageDays.filter((d): d is string => typeof d === 'string') : []),
  ])).sort();
  const completed = Array.from(new Set([
    ...progress.completed,
    ...(Array.isArray(cloudMeta.completed) ? cloudMeta.completed.filter((n): n is number => Number.isInteger(n)) : []),
  ])).sort((a, b) => a - b);
  const streak = pickProfile(localProfile, cleanProfile(cloudMeta.streakDays, cloudMeta.lastSessionDate));

  // Union with the cloud copy, like everything else.
  const favorites = new Map<string, FavoriteRow>();
  for (const f of cleanFavorites(cloudMeta.favorites)) favorites.set(f.id, f);
  for (const f of await getFavorites()) {
    favorites.set(f.wordId, { id: f.wordId, w: f.word, m: f.moduleId, at: f.addedAt });
  }

  await setDoc(userRef, {
    v: BACKUP_VERSION,
    favorites: Array.from(favorites.values()),
    usageDays: days,
    completed,
    streakDays: streak.streakDays,
    lastSessionDate: streak.lastSessionDate,
    updatedAt: new Date().toISOString(),
  });

  // 4) Words, one document per lesson, merged with the cloud copy of that lesson.
  const grouped = groupByModule(words);
  let uploadedWords = 0;
  let batch = writeBatch(firestore);
  let ops = 0;
  for (const [moduleId, localMap] of grouped) {
    const lessonRef = doc(firestore, 'users', user.uid, 'lessons', moduleId);
    const existing = (await getDoc(lessonRef)).data() as { words?: unknown } | undefined;
    const merged = new Map<string, WordRow>();
    if (Array.isArray(existing?.words)) {
      for (const w of existing!.words as unknown[]) if (isWordRow(w)) merged.set(w.id, w);
    }
    for (const [id, w] of localMap) merged.set(id, w); // local wins
    batch.set(lessonRef, { words: Array.from(merged.values()), updatedAt: new Date().toISOString() });
    uploadedWords += merged.size;
    if (++ops >= 400) { await batch.commit(); batch = writeBatch(firestore); ops = 0; }
  }
  if (ops > 0) await batch.commit();

  return { usageDays: days.length, completedLessons: completed.length, words: uploadedWords, streakDays: streak.streakDays };
}

// ─── Restore ──────────────────────────────────────────────────────────────────

export async function restoreFromCloud(): Promise<BackupSummary | null> {
  const user = await ensureSignedIn();
  const { firestore } = getFirebase();

  const metaSnap = await getDoc(doc(firestore, 'users', user.uid));
  if (!metaSnap.exists()) return null; // no backup for this account yet
  const meta = metaSnap.data() as MetaDoc;

  // Progress: union, never removes anything that exists locally.
  const merged = await mergeLessonProgress({ usageDays: meta.usageDays, completed: meta.completed });

  // Streak: keep whichever side is more recent.
  const profile = await getUserProfile();
  const local = { streakDays: profile?.streakDays ?? 0, lastSessionDate: profile?.lastSessionDate ?? null };
  const chosen = pickProfile(local, cleanProfile(meta.streakDays, meta.lastSessionDate));
  if (chosen.streakDays !== local.streakDays || chosen.lastSessionDate !== local.lastSessionDate) {
    await updateUserProfile({ streakDays: chosen.streakDays, lastSessionDate: chosen.lastSessionDate });
  }

  // Words: only fill explanations the device does not have yet.
  const db = getDb();
  const lessonSnaps = await getDocs(collection(firestore, 'users', user.uid, 'lessons'));
  let restoredWords = 0;
  for (const snap of lessonSnaps.docs) {
    const list = (snap.data() as { words?: unknown }).words;
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!isWordRow(item)) continue;
      let parsed: any;
      try { parsed = JSON.parse(item.c); } catch { continue; }
      if (!parsed || !Array.isArray(parsed.examples)) continue;

      // Same insert the lesson screen uses, so a later lesson open is a no-op.
      await db.runAsync(
        `INSERT OR IGNORE INTO words (id, word, module_id, lifecycle_stage, created_at)
         VALUES (?, ?, ?, 'new', datetime('now'))`,
        [item.id, item.w, item.m]
      );
      const res = await db.runAsync(
        `UPDATE words
            SET explanation_cache = ?, definition = ?, arabic_translation = ?, examples = ?
          WHERE id = ? AND explanation_cache IS NULL`,
        [
          item.c,
          typeof parsed.definition === 'string' ? parsed.definition : null,
          typeof parsed.arabicTranslation === 'string' ? parsed.arabicTranslation : null,
          JSON.stringify(parsed.examples),
          item.id,
        ]
      );
      if (res.changes > 0) restoredWords++;
    }
  }

  // Recall: restore cards, review history, and Recall-only examples.
  // The SQLite merge uses INSERT OR IGNORE, so existing local rows are preserved.
  const recallRows: Partial<RecallBackupData> = { cards: [], logs: [], examples: [] };
  for (const collectionName of RECALL_COLLECTIONS) {
    const snap = await getDocs(collection(firestore, 'users', user.uid, 'recall', collectionName, 'items'));
    const rows = snap.docs.map((d) => d.data());
    if (collectionName === 'recall_cards') recallRows.cards = rows as RecallBackupData['cards'];
    else if (collectionName === 'recall_logs') recallRows.logs = rows as RecallBackupData['logs'];
    else recallRows.examples = rows as RecallBackupData['examples'];
  }
  await mergeRecallBackupData(recallRows);

  // Favorites: only adds. The word row itself comes from the lesson or the cache above.
  for (const fav of cleanFavorites(meta.favorites)) await addFavorite(fav.id, fav.w, fav.m, fav.at);

  return {
    usageDays: merged.usageDays,
    completedLessons: merged.completed,
    words: restoredWords,
    streakDays: chosen.streakDays,
  };
}
