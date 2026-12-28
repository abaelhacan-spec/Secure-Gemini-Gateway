import { EnText } from '@/components/EnText';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, Pressable, useColorScheme, ScrollView, ActivityIndicator,
} from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { Rating } from 'ts-fsrs';
import colors from '@/constants/colors';
import { SpeakButton } from '@/components/SpeakButton';
import { useApp } from '@/src/context/AppContext';
import { useAiWordExplain, useAiTranslateExamples } from '@/lib/ai/hooks';
import { getCachedWordExplanation, type CachedWordExplanation } from '@/src/db/database';
import {
  getDueRecallEntries, previewRecall, reviewRecallEntry, formatRecallInterval,
  getRecallExamples, saveRecallExamples,
  type RecallEntry, type RecallGrade, type RecallExamples,
} from '@/src/db/recall';
import { hasTatoebaExample, TATOEBA_CREDIT } from '@/src/db/examples';

const REGEN_FAILED_MSG = 'تعذّر توليد جملة جديدة الآن، أبقينا لك الجملة السابقة ✓';

function cleanStrings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.trim())
    .filter((v) => v.length > 0);
}

/** Sentences already shown per word during this app run. */
const shownSentences = new Map<string, Set<string>>();

/**
 * Nabih Recall — FSRS-based review session. Works fully offline: the word's
 * meaning and example come from what is already stored on the device.
 */
export default function RecallScreen() {
  const insets = useSafeAreaInsets();
  const colorScheme = useColorScheme();
  const theme = colorScheme === 'dark' ? colors.dark : colors.light;

  const [loading, setLoading] = useState(true);
  const [queue, setQueue] = useState<RecallEntry[]>([]);
  const [position, setPosition] = useState(0);
  const [reviewedCount, setReviewedCount] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [details, setDetails] = useState<CachedWordExplanation | null>(null);
  // Sentences fetched from this screen. Stored apart from the lesson sentences.
  const [recallExamples, setRecallExamples] = useState<RecallExamples | null>(null);
  const [saving, setSaving] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [regenNotice, setRegenNotice] = useState<string | null>(null);
  const { buildMemorySnapshot } = useApp();
  const wordMutation = useAiWordExplain();
  const translateMutation = useAiTranslateExamples();

  // Loads the due words and (re)starts the session from the beginning.
  const loadQueue = useCallback(async () => {
    setLoading(true);
    try {
      setQueue(await getDueRecallEntries(30));
      setPosition(0);
      setReviewedCount(0);
      setRevealed(false);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  const current = queue[position];

  // Guards against a slow Gemini answer landing on a different card.
  const activeKeyRef = useRef<string | undefined>(current?.wordKey);
  activeKeyRef.current = current?.wordKey;

  // A new card starts clean: no leftover spinner or notice from the previous one.
  useEffect(() => {
    setRegenerating(false);
    setRegenNotice(null);
  }, [current?.wordKey]);

  useEffect(() => {
    if (!regenNotice) return;
    const t = setTimeout(() => setRegenNotice(null), 4000);
    return () => clearTimeout(t);
  }, [regenNotice]);

  // Load the stored meaning/example for the current word (local only).
  useEffect(() => {
    let cancelled = false;
    setDetails(null);
    if (!current?.wordId) return;
    getCachedWordExplanation(current.wordId).then((d) => {
      if (!cancelled) setDetails(d);
    });
    return () => { cancelled = true; };
  }, [current?.wordKey]);

  // Recall's own sentences (if the user fetched some) win over the lesson ones.
  useEffect(() => {
    let cancelled = false;
    setRecallExamples(null);
    if (!current?.wordKey) return;
    getRecallExamples(current.wordKey)
      .then((r) => { if (!cancelled) setRecallExamples(r); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [current?.wordKey]);

  const shownExamples = recallExamples?.examples ?? details?.examples ?? [];
  const shownTranslations = recallExamples ? recallExamples.exampleTranslations : details?.exampleTranslations;

  const preview = useMemo(() => (current ? previewRecall(current.card) : null), [current?.wordKey, revealed]);

  const handleReveal = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setRevealed(true);
  }, []);

  const handleGrade = useCallback(async (grade: RecallGrade) => {
    if (!current || saving) return;
    setSaving(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      const { card } = await reviewRecallEntry(current, grade);
      // A forgotten word comes back once more at the end of this session.
      if (grade === Rating.Again) {
        setQueue((q) => [...q, { ...current, card }]);
      }
      setReviewedCount((c) => c + 1);
      setRevealed(false);
      setPosition((p) => p + 1);
    } finally {
      setSaving(false);
    }
  }, [current, saving]);

  /** "جملة جديدة" — asks Gemini for new example sentences for this word and
   * stores them ONLY for Recall (table recall_examples). The lesson sentences
   * are never read-modified-written here. New sentences replace the shown ones
   * only if they are usable and different; otherwise nothing changes.
   * Separate from the header refresh button, which only reloads the queue. */
  const handleNewSentence = useCallback(async () => {
    if (!current || regenerating) return;
    const { wordKey, word } = current;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setRegenNotice(null);
    setRegenerating(true);
    let notice: string | null = REGEN_FAILED_MSG;
    try {
      const memory = await buildMemorySnapshot();
      // Avoid the lesson's sentences and every one this card has shown.
      const seen = shownSentences.get(wordKey) ?? new Set<string>();
      [...(details?.examples ?? []), ...shownExamples.slice(0, 1)].forEach((s) => seen.add(s));
      shownSentences.set(wordKey, seen);
      const res: any = await wordMutation.mutateAsync({ data: { word, userMemory: memory, avoid: [...seen] } });
      const examples = cleanStrings(res?.examples);
      const norm = (x: string) => x.trim().toLowerCase();
      const old = new Set([...shownExamples, ...(details?.examples ?? [])].map(norm));
      const different = examples.some((e) => !old.has(norm(e)));

      if (examples.length >= 1 && different) {
        let exampleTranslations = cleanStrings(res?.exampleTranslations);
        const needed = Math.min(2, examples.length);
        if (exampleTranslations.length < needed) {
          try {
            const tr = await translateMutation.mutateAsync({ data: { sentences: examples.slice(0, needed) } });
            const t = cleanStrings(tr?.translations);
            exampleTranslations = t.length >= needed ? t : [];
          } catch {
            exampleTranslations = [];
          }
        }
        const next: RecallExamples = { examples, exampleTranslations };
        await saveRecallExamples(wordKey, next);
        if (activeKeyRef.current === wordKey) setRecallExamples(next);
        notice = null;
      }
    } catch {
      // Keep the previous sentences (nothing was saved).
    } finally {
      if (activeKeyRef.current === wordKey) {
        setRegenerating(false);
        setRegenNotice(notice);
      }
    }
  }, [current, regenerating, shownExamples, details, buildMemorySnapshot, wordMutation, translateMutation]);

  const buttons: { grade: RecallGrade; label: string; bg: string; fg: string }[] = [
    { grade: Rating.Again, label: 'لم أتذكر', bg: theme.dangerSoft, fg: theme.danger },
    { grade: Rating.Hard, label: 'بصعوبة', bg: theme.warningSoft, fg: theme.warning },
    { grade: Rating.Good, label: 'جيدًا', bg: theme.primarySoft, fg: theme.primary },
    { grade: Rating.Easy, label: 'سهلة جدًا', bg: theme.successSoft, fg: theme.success },
  ];

  const header = (
    <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
      <Pressable onPress={() => router.back()} style={styles.closeBtn}>
        <Feather name="x" size={24} color={theme.text} />
      </Pressable>
      <Text style={[styles.title, { color: theme.text }]}>Nabih Recall</Text>
      <Pressable
        onPress={() => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          loadQueue();
        }}
        disabled={saving}
        accessibilityRole="button"
        accessibilityLabel="تحديث"
        style={[styles.closeBtn, { opacity: saving ? 0.4 : 1 }]}
      >
        <Feather name="refresh-cw" size={20} color={theme.text} />
      </Pressable>
    </View>
  );

  if (loading) {
    return (
      <View style={[styles.container, { backgroundColor: theme.background, alignItems: 'center', justifyContent: 'center' }]}>
        <ActivityIndicator size="large" color={theme.primary} />
      </View>
    );
  }

  if (queue.length === 0) {
    return (
      <View style={[styles.container, { backgroundColor: theme.background }]}>
        {header}
        <View style={styles.completeWrap}>
          <Text style={{ fontSize: 56 }}>✅</Text>
          <Text style={[styles.completeTitle, { color: theme.text }]}>لا توجد كلمات مستحقة الآن</Text>
          <Text style={[styles.completeSub, { color: theme.textSecondary }]}>
            تُضاف الكلمات تلقائيًا إلى Nabih Recall عندما تتعلمها داخل الدروس
          </Text>
          <Pressable style={[styles.primaryBtn, { backgroundColor: theme.primary }]} onPress={() => router.back()}>
            <Text style={styles.primaryBtnText}>العودة</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  if (!current) {
    return (
      <View style={[styles.container, { backgroundColor: theme.background }]}>
        <View style={styles.completeWrap}>
          <Text style={{ fontSize: 56 }}>🎉</Text>
          <Text style={[styles.completeTitle, { color: theme.text }]}>أحسنت!</Text>
          <Text style={[styles.completeSub, { color: theme.textSecondary }]}>
            أنهيت {reviewedCount} مراجعة في هذه الجلسة
          </Text>
          <Pressable style={[styles.primaryBtn, { backgroundColor: theme.primary }]} onPress={() => router.back()}>
            <Text style={styles.primaryBtnText}>العودة</Text>
          </Pressable>
          <Pressable style={styles.refreshLink} onPress={loadQueue}>
            <Feather name="refresh-cw" size={16} color={theme.primary} />
            <Text style={[styles.refreshLinkText, { color: theme.primary }]}>تحديث القائمة</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const meaning = details?.arabicTranslation || current.meaning;

  return (
    <View style={[styles.container, { backgroundColor: theme.background }]}>
      {header}
      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 24 }]}
        showsVerticalScrollIndicator={false}
      >
        <EnText style={[styles.counter, { color: theme.textSecondary }]}>
          {Math.min(position + 1, queue.length)} / {queue.length}
        </EnText>

        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <View style={styles.wordRow}>
            <EnText selectable style={[styles.word, { color: theme.text }]}>{current.word}</EnText>
            <SpeakButton text={current.word} id={`recall-${current.wordKey}`} size={18} />
          </View>

          {!revealed ? (
            <Pressable style={[styles.revealBtn, { backgroundColor: theme.primarySoft }]} onPress={handleReveal}>
              <Feather name="eye" size={18} color={theme.primary} />
              <Text style={[styles.revealText, { color: theme.primary }]}>اضغط لإظهار المعنى</Text>
            </Pressable>
          ) : (
            <View style={{ gap: 12, alignItems: 'center' }}>
              {!!meaning && <Text selectable style={[styles.meaning, { color: theme.primary }]}>{meaning}</Text>}
              {!!details?.definition && (
                <EnText selectable style={[styles.definition, { color: theme.textSecondary }]}>{details.definition}</EnText>
              )}
              {!!shownExamples[0] && (
                <View style={[styles.exampleBox, { borderLeftColor: theme.primary }]}>
                  <EnText selectable style={[styles.exampleText, { color: theme.text }]}>"{shownExamples[0]}"</EnText>
                  {!!shownTranslations?.[0] && (
                    <Text selectable style={[styles.exampleTrans, { color: theme.textSecondary }]}>
                      {shownTranslations[0]}
                    </Text>
                  )}
                </View>
              )}
              {!!shownExamples[0] && hasTatoebaExample(current.word, [shownExamples[0]]) && (
                <Text style={[styles.sourceCredit, { color: theme.muted }]}>{TATOEBA_CREDIT}</Text>
              )}

              <View style={styles.sentenceActions}>
                {!!shownExamples[0] && (
                  <SpeakButton
                    text={shownExamples[0]}
                    id={`recall-ex-${current.wordKey}-${shownExamples[0].length}`}
                    size={18}
                  />
                )}
                <Pressable
                    onPress={handleNewSentence}
                    disabled={regenerating}
                    accessibilityRole="button"
                    accessibilityLabel="جملة جديدة"
                    style={[styles.newSentenceBtn, { backgroundColor: theme.primarySoft, opacity: regenerating ? 0.7 : 1 }]}
                  >
                    {regenerating ? (
                      <ActivityIndicator size="small" color={theme.primary} />
                    ) : (
                      <Feather name="refresh-ccw" size={16} color={theme.primary} />
                    )}
                    <Text style={[styles.newSentenceText, { color: theme.primary }]}>
                      {regenerating ? 'جارٍ التوليد...' : 'جملة جديدة'}
                    </Text>
                </Pressable>
              </View>
              {!!regenNotice && (
                <Text style={[styles.regenNotice, { color: theme.warning }]}>{regenNotice}</Text>
              )}
            </View>
          )}
        </View>

        {revealed && preview && (
          <View style={styles.gradeRow}>
            {buttons.map((b) => (
              <Pressable
                key={b.grade}
                disabled={saving}
                onPress={() => handleGrade(b.grade)}
                style={({ pressed }) => [
                  styles.gradeBtn,
                  { backgroundColor: b.bg, opacity: saving ? 0.5 : pressed ? 0.85 : 1 },
                ]}
              >
                <Text style={[styles.gradeLabel, { color: b.fg }]}>{b.label}</Text>
                <Text style={[styles.gradeInterval, { color: b.fg }]}>
                  {formatRecallInterval(preview[b.grade])}
                </Text>
              </Pressable>
            ))}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingBottom: 12 },
  closeBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 16, fontFamily: 'Inter_600SemiBold' },
  scroll: { paddingHorizontal: 24, paddingTop: 8, gap: 20 },
  counter: { fontSize: 13, fontFamily: 'Inter_500Medium', textAlign: 'center' },
  card: { borderWidth: 1, borderRadius: 20, padding: 24, gap: 20, alignItems: 'center' },
  wordRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  word: { fontSize: 32, fontFamily: 'Inter_700Bold', textAlign: 'center' },
  revealBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 14, paddingHorizontal: 20, borderRadius: colors.radius },
  revealText: { fontSize: 15, fontFamily: 'Inter_600SemiBold' },
  meaning: { fontSize: 22, fontFamily: 'Inter_600SemiBold', textAlign: 'center' },
  definition: { fontSize: 14, fontFamily: 'Inter_400Regular', textAlign: 'center', lineHeight: 22 },
  exampleBox: { borderLeftWidth: 3, paddingLeft: 12, gap: 4, alignSelf: 'stretch' },
  exampleText: { fontSize: 15, fontFamily: 'Inter_500Medium', lineHeight: 24 },
  exampleTrans: { fontSize: 14, fontFamily: 'Inter_400Regular', lineHeight: 22, textAlign: 'right', writingDirection: 'rtl' },
  sourceCredit: { fontSize: 11, fontFamily: 'Inter_400Regular', textAlign: 'center' },
  sentenceActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12 },
  newSentenceBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 8, paddingHorizontal: 14, borderRadius: 18 },
  newSentenceText: { fontSize: 13, fontFamily: 'Inter_600SemiBold' },
  regenNotice: { fontSize: 12, fontFamily: 'Inter_400Regular', textAlign: 'center' },
  gradeRow: { flexDirection: 'row', gap: 8 },
  gradeBtn: { flex: 1, borderRadius: colors.radius, paddingVertical: 12, alignItems: 'center', gap: 2 },
  gradeLabel: { fontSize: 13, fontFamily: 'Inter_700Bold', textAlign: 'center' },
  gradeInterval: { fontSize: 11, fontFamily: 'Inter_500Medium', opacity: 0.8 },
  refreshLink: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 8 },
  refreshLinkText: { fontSize: 14, fontFamily: 'Inter_500Medium' },
  completeWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24, gap: 16 },
  completeTitle: { fontSize: 24, fontFamily: 'Inter_700Bold', textAlign: 'center' },
  completeSub: { fontSize: 15, fontFamily: 'Inter_400Regular', textAlign: 'center', lineHeight: 24 },
  primaryBtn: { paddingVertical: 16, paddingHorizontal: 32, borderRadius: colors.radius },
  primaryBtnText: { color: '#FFFFFF', fontSize: 16, fontFamily: 'Inter_600SemiBold' },
});
