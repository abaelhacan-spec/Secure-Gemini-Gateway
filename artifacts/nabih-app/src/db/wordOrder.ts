/** محرك «رتّب الجملة»: يختار الجمل حسب مستوى المتعلم وكلماته وأخطائه. */
import { getDb } from './database';
import data from './oxford_examples.json';

const BANK = data as Record<string, string[]>;
const clean = (t: string) => t.replace(/^["“”'(]+|[.,!?;:"“”')…]+$/g, '');
const split = (s: string) => s.split(/\s+/).map(clean).filter(Boolean);

// كلمات تظهر بحرف صغير وسط الجمل: نصغّرها في أول الجملة حتى لا تكشف مكانها
const LOWER = new Set<string>();
Object.values(BANK).forEach((list) =>
  list.forEach((s) => split(s).slice(1).forEach((t) => { if (t === t.toLowerCase()) LOWER.add(t); }))
);

export interface Puzzle {
  sentence: string;
  words: string[];
  tiles: { id: number; text: string }[];
  given: number; // عدد الكلمات الموضوعة مسبقاً
  isReview: boolean;
}

export interface State {
  skill: number; // طول الجملة المناسب تقريباً (4 إلى 12)
  turn: number;
  streak: number;
  recent: string[];
  review: { s: string; due: number }[];
  weak: Record<string, number>;
}

const START: State = { skill: 5, turn: 0, streak: 0, recent: [], review: [], weak: {} };

async function table() {
  await getDb().execAsync('CREATE TABLE IF NOT EXISTS word_order_state (id INTEGER PRIMARY KEY, json TEXT NOT NULL)');
}

export async function loadState(): Promise<State> {
  await table();
  const row = await getDb().getFirstAsync<{ json: string }>('SELECT json FROM word_order_state WHERE id = 1');
  return row ? { ...START, ...JSON.parse(row.json) } : START;
}

export async function saveState(s: State): Promise<void> {
  await table();
  await getDb().runAsync('INSERT OR REPLACE INTO word_order_state (id, json) VALUES (1, ?)', [JSON.stringify(s)]);
}

export async function loadLearnedWords(): Promise<Set<string>> {
  const rows = await getDb().getAllAsync<{ word: string }>(
    "SELECT word FROM words WHERE definition IS NOT NULL OR lifecycle_stage != 'new'"
  );
  return new Set(rows.map((r) => r.word.toLowerCase()));
}

function shuffle<T>(a: T[]): T[] {
  const r = [...a];
  for (let i = r.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [r[i], r[j]] = [r[j], r[i]];
  }
  return r;
}

export function nextPuzzle(state: State, learned: Set<string>): Puzzle | null {
  const pool: string[] = [];
  Object.entries(BANK).forEach(([key, list]) => {
    if (key.split(',').some((k) => learned.has(k.trim().toLowerCase()))) pool.push(...list);
  });
  if (!pool.length) return null;

  const due = state.review.find((r) => r.due <= state.turn);
  let sentence = due?.s;

  if (!sentence) {
    const recent = new Set(state.recent);
    const fresh = pool.filter((s) => !recent.has(s));
    let best = Infinity;
    for (const s of shuffle(fresh.length ? fresh : pool).slice(0, 250)) {
      const w = split(s).map((t) => t.toLowerCase());
      if (w.length < 3) continue;
      const unknown = w.filter((t) => !learned.has(t)).length / w.length;
      const weak = w.reduce((n, t) => n + (state.weak[t] ?? 0), 0);
      // الأقرب لمستواه، بكلمات يعرفها، مع تفضيل كلمات أخطأ فيها
      const score = Math.abs(w.length - state.skill) + unknown * 3 - Math.min(weak, 4) * 0.4 + Math.random();
      if (score < best) { best = score; sentence = s; }
    }
  }
  if (!sentence) return null;

  const words = split(sentence);
  if (words[0] !== 'I' && LOWER.has(words[0].toLowerCase())) words[0] = words[0].toLowerCase();

  const given = state.skill < 6 ? 1 : 0; // مساعدة للمبتدئ
  const rest = words.slice(given);
  if (state.skill >= 9) {
    // تحدٍّ: كلمة زائدة
    const used = new Set(words.map((t) => t.toLowerCase()));
    const extra = shuffle(split(shuffle(pool)[0])).find((t) => !used.has(t.toLowerCase()));
    if (extra) rest.push(extra.toLowerCase());
  }
  let tiles = shuffle(rest.map((text, id) => ({ id, text })));
  if (tiles.map((t) => t.text).join(' ') === rest.join(' ')) tiles = tiles.reverse();

  return { sentence, words, tiles, given, isReview: !!due };
}

export function applyAnswer(state: State, p: Puzzle, ok: boolean): State {
  const weak = { ...state.weak };
  p.words.forEach((t) => {
    const k = t.toLowerCase();
    const n = (weak[k] ?? 0) + (ok ? -1 : 1);
    if (n > 0) weak[k] = n; else delete weak[k];
  });
  const turn = state.turn + 1;
  const review = state.review.filter((r) => r.s !== p.sentence);
  if (!ok) review.push({ s: p.sentence, due: turn + 3 });
  const streak = ok ? state.streak + 1 : 0;
  // المراجعة لا ترفع المستوى، وثلاث إجابات متتالية ترفعه أسرع
  const delta = !ok ? -0.6 : p.isReview ? 0 : streak >= 3 ? 0.5 : 0.3;
  return {
    turn, streak, weak,
    skill: Math.min(12, Math.max(4, state.skill + delta)),
    review: review.slice(-50),
    recent: [...state.recent, p.sentence].slice(-300),
  };
}
