// ⚠️ TEMPORARY — احذف هذا الملف بعد تنظيف المراجعة.
// يحذف بطاقات كلمات الدرس الأول القديم (القائمة غير المرتبة) من نظام Recall،
// ويمنع إعادة إضافتها أثناء فترة التنظيف.

import { getDb } from './database';

export const OLD_LESSON1_KEYS: string[] = [
  'a', 'abandon', 'ability', 'able', 'abroad', 'absolute', 'absolutely', 'academic',
  'accept', 'acceptable', 'access', 'accident', 'accompany', 'according to', 'account',
  'accurate', 'accuse', 'achieve', 'achievement', 'acknowledge', 'acquire', 'act',
  'active', 'actual', 'actually', 'ad', 'adapt', 'addition', 'additional',
  'administration', 'admire', 'admit', 'adopt', 'advance', 'advanced', 'advantage',
  'adventure', 'advertise', 'advertisement', 'advertising',
];

const OLD_SET = new Set(OLD_LESSON1_KEYS);

export function isOldLesson1Key(wordKey: string): boolean {
  return OLD_SET.has(wordKey.trim().toLowerCase());
}

export async function purgeOldLesson1Recall(): Promise<void> {
  try {
    const db = getDb();
    const placeholders = OLD_LESSON1_KEYS.map(() => '?').join(',');
    await db.runAsync(`DELETE FROM recall_examples WHERE word_key IN (${placeholders})`, OLD_LESSON1_KEYS);
    await db.runAsync(`DELETE FROM recall_logs WHERE word_key IN (${placeholders})`, OLD_LESSON1_KEYS);
    await db.runAsync(`DELETE FROM recall_cards WHERE word_key IN (${placeholders})`, OLD_LESSON1_KEYS);
  } catch {
    // التنظيف المؤقت لا يجب أن يوقف التطبيق.
  }
}
