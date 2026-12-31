import { EnText } from '@/components/EnText';
import { isolateLatin } from '@/src/ui/bidi';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, Pressable, Animated,
  useColorScheme, Dimensions, ScrollView, ActivityIndicator, TextInput,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import colors from '@/constants/colors';
import { AskWordSheet } from '@/components/AskWordSheet';
import { SpeakButton } from '@/components/SpeakButton';
import { getModuleById, type SeedWord, type Module } from '@/src/db/seed';
import {
  getModuleByLessonId, lessonNumberFromId, isLessonUnlocked,
  getUsageDaysRemainingForLesson, markLessonCompleted, getCompletedLessons,
} from '@/src/db/lessons';
import {
  getDb, getWordsByIds, saveWordExplanation, getCachedWordExplanation, completeInitialLearning,
  recordWordUsedInSentence, upsertTodayJournal, getTodayJournal,
  type Word,
} from '@/src/db/database';
import {
  buildPracticeSet, wordsNeedingAiFallback, checkAnswer,
  type PracticeExercise,
} from '@/src/db/practiceExercises';
import { enrollRecallWord } from '@/src/db/recall';
import { addFavorite, getFavorites, removeFavorite } from '@/src/db/favorites';
import { useApp } from '@/src/context/AppContext';
import { useAiWordExplain, useAiSentenceCorrect, useAiExerciseGenerate, useAiTranslateExamples } from '@/lib/ai/hooks';
import { getSenseKey } from '@/src/db/wordSense';
import { hasTatoebaExample, TATOEBA_CREDIT } from '@/src/db/examples';

const { width } = Dimensions.get('window');
const CARD_WIDTH = width - 48;
const MIN_SENTENCES = 3;
const MAX_SENTENCES = 4;

type Stage = 'learn' | 'practice' | 'writing' | 'complete';

interface Explanation {
  definition: string;
  arabicTranslation: string;
  pronunciation: string;
  examples: string[];
  /** Arabic translation of each example, same order. Missing on older stored words. */
  exampleTranslations?: string[];
  tip: string | null;
  senseKey?: string;
}

interface SentenceResult {
  sentence: string;
  correctedText: string;
  explanation: string;
  isCorrect: boolean;
}

export default function LessonScreen() {
  const insets = useSafeAreaInsets();
  const colorScheme = useColorScheme();
  const theme = colorScheme === 'dark' ? colors.dark : colors.light;
  const { moduleId, wordId } = useLocalSearchParams<{ moduleId: string; wordId?: string }>();
  const { buildMemorySnapshot, updateStreak } = useApp();

  const lessonNumber = lessonNumberFromId(moduleId ?? '');
  const [module, setModule] = useState<Module | null | undefined>(
    lessonNumber ? getModuleByLessonId(moduleId ?? '') : getModuleById(moduleId ?? '')
  );
  const [stage, setStage] = useState<Stage>('learn');
  const [lockState, setLockState] = useState<'checking' | 'locked' | 'unlocked'>(
    lessonNumber ? 'checking' : 'unlocked'
  );
  const [daysRemaining, setDaysRemaining] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function loadModule() {
      const resolved = lessonNumber ? getModuleByLessonId(moduleId ?? '') : getModuleById(moduleId ?? '');
      if (cancelled) return;
      setModule(resolved ?? null);

      if (lessonNumber) {
        const unlocked = await isLessonUnlocked(lessonNumber);
        if (cancelled) return;
        if (!unlocked) {
          const remaining = await getUsageDaysRemainingForLesson(lessonNumber);
          if (cancelled) return;
          setDaysRemaining(remaining);
          setLockState('locked');
          return;
        }
        setLockState('unlocked');
      }

      if (resolved) ensureWordsInDb(resolved.words, moduleId ?? '');
    }
    loadModule();
    updateStreak();
    return () => {
      cancelled = true;
    };
  }, [moduleId]);

  if (module === undefined || lockState === 'checking') {
    return (
      <View style={[styles.container, { backgroundColor: theme.background, alignItems: 'center', justifyContent: 'center' }]}>
        <ActivityIndicator size="large" color={theme.primary} />
      </View>
    );
  }
  if (!module) {
    return (
      <View style={[styles.container, { backgroundColor: theme.background }]}>
        <Text style={[styles.errorText, { color: theme.text }]}>الوحدة غير موجودة</Text>
      </View>
    );
  }
  if (lockState === 'locked') {
    return (
      <ScrollView
        style={styles.container}
        contentContainerStyle={[styles.completeScroll, { backgroundColor: theme.background, paddingTop: insets.top + 20, paddingBottom: insets.bottom + 40 }]}
        showsVerticalScrollIndicator={false}
      >
        <Text style={{ fontSize: 64 }}>🔒</Text>
        <Text style={[styles.completeTitle, { color: theme.text, fontSize: 26 }]}>{module.titleAr} مقفل</Text>
        <Text style={[styles.completeSub, { color: theme.textSecondary }]}>
          {daysRemaining > 0
            ? `يفتح هذا الدرس بعد ${daysRemaining} ${daysRemaining === 1 ? 'يوم استخدام' : 'أيام استخدام'} إضافية للتطبيق\n(الأيام تُحتسب عند فتح التطبيق فعليًا، وليست أيام التقويم)`
            : 'هذا الدرس لم يُفتح بعد'}
        </Text>
        <Pressable style={[styles.nextBtn, { backgroundColor: theme.primary }]} onPress={() => router.back()}>
          <Text style={styles.nextBtnText}>العودة</Text>
        </Pressable>
      </ScrollView>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: theme.background }]}>
      {/* Header */}
      <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
        <Pressable onPress={() => router.back()} style={styles.closeBtn}>
          <Feather name="x" size={24} color={theme.text} />
        </Pressable>
        <View style={styles.headerCenter}>
          <Text style={[styles.moduleTitle, { color: theme.text }]}>{module.titleAr}</Text>
          <Text style={[styles.progress, { color: theme.textSecondary }]}>
            {stageLabel(stage)}
          </Text>
        </View>
        <View style={{ width: 40 }} />
      </View>

      {/* Stage indicator */}
      <View style={styles.stagesRow}>
        {(['learn', 'practice', 'writing'] as Stage[]).map((s, i) => (
          <View key={s} style={styles.stageStepWrap}>
            <View style={[
              styles.stageDot,
              {
                backgroundColor: stage === s ? theme.primary : stageDone(stage, s) ? theme.success : theme.border,
              },
            ]} />
            {i < 2 && <View style={[styles.stageLine, { backgroundColor: stageDone(stage, (['learn', 'practice', 'writing'] as Stage[])[i + 1]) || stage === (['learn', 'practice', 'writing'] as Stage[])[i + 1] ? theme.success : theme.border }]} />}
          </View>
        ))}
      </View>

      {stage === 'learn' && (
        <LearnStage
          theme={theme}
          module={module}
          insets={insets}
          onDone={() => setStage('practice')}
          initialWordId={wordId}
        />
      )}
      {stage === 'practice' && (
        <PracticeStage
          theme={theme}
          module={module}
          insets={insets}
          buildMemorySnapshot={buildMemorySnapshot}
          onDone={() => setStage('writing')}
        />
      )}
      {stage === 'writing' && (
        <WritingStage
          theme={theme}
          module={module}
          insets={insets}
          buildMemorySnapshot={buildMemorySnapshot}
          onDone={() => setStage('complete')}
        />
      )}
      {stage === 'complete' && (
        <CompleteStage theme={theme} module={module} insets={insets} lessonNumber={lessonNumber} />
      )}
    </View>
  );
}

function stageLabel(stage: Stage): string {
  switch (stage) {
    case 'learn': return 'التعلّم';
    case 'practice': return 'التدريب';
    case 'writing': return 'الكتابة';
    case 'complete': return 'اكتمل الدرس';
  }
}

function stageDone(current: Stage, check: Stage): boolean {
  const order: Stage[] = ['learn', 'practice', 'writing', 'complete'];
  return order.indexOf(current) > order.indexOf(check);
}

async function ensureWordsInDb(words: SeedWord[], moduleId: string) {
  const db = getDb();
  for (const w of words) {
    await db.runAsync(
      `INSERT OR IGNORE INTO words (id, word, arabic_translation, definition, module_id, lifecycle_stage, created_at)
       VALUES (?, ?, ?, ?, ?, 'new', datetime('now'))`,
      [w.id, w.word, w.arabicTranslation, w.definition, moduleId]
    );
  }
}

// ─── Example-sentence helpers ─────────────────────────────────────────────────

function cleanStrings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.trim())
    .filter((v) => v.length > 0);
}

/** True when every displayed example (max 2) has an Arabic translation. */
function hasTranslations(exp: Explanation): boolean {
  const needed = Math.min(2, exp.examples.length);
  return cleanStrings(exp.exampleTranslations).length >= needed;
}

/** A regenerated result replaces the stored sentences only if it is usable
 * (at least 2 real sentences, a definition and a translation) AND actually
 * different from what the student already has. Otherwise the old ones stay. */
function isBetterExplanation(next: Explanation, prev: Explanation | null): boolean {
  if (next.examples.length < 2) return false;
  if (!next.definition.trim() || !next.arabicTranslation.trim()) return false;
  if (!prev) return true;
  const norm = (s: string) => s.trim().toLowerCase();
  const old = new Set(prev.examples.map(norm));
  return next.examples.some((e) => !old.has(norm(e)));
}

const REGEN_FAILED_MSG = 'تعذّر توليد جمل أفضل الآن، أعدنا لك الجمل السابقة ✓';

/** Undo history for regenerated sentences, per word. It lives only in memory
 * (module scope), so it survives navigating between cards/screens during the
 * current app run but is wiped automatically when the app is closed. Only the
 * latest displayed sentences are persisted (in the words table); the history
 * itself is never written to disk. */
const sentenceUndoStack = new Map<string, Explanation[]>();
const MAX_UNDO_PER_WORD = 20;
/** Every sentence shown per word during this app run, so ↺ never repeats one. */
const shownSentences = new Map<string, Set<string>>();

// ─── Stage 1: Learn ───────────────────────────────────────────────────────────

function LearnStage({
  theme, module, insets, onDone, initialWordId,
}: {
  theme: any; module: Module; insets: any; onDone: () => void; initialWordId?: string;
}) {
  // Opened from search: start directly on that word's card.
  const [currentIndex, setCurrentIndex] = useState(() => {
    if (!initialWordId) return 0;
    const i = module.words.findIndex((w) => w.id === initialWordId);
    return i >= 0 ? i : 0;
  });
  const [phase, setPhase] = useState<'word' | 'reveal'>('word');
  const [explanation, setExplanation] = useState<Explanation | null>(null);
  const [regenerating, setRegenerating] = useState(false);
  const [regenNotice, setRegenNotice] = useState<string | null>(null);
  const [showTranslation, setShowTranslation] = useState(false);
  const [, setStackVersion] = useState(0);
  const { buildMemorySnapshot } = useApp();
  const wordMutation = useAiWordExplain();
  const translateMutation = useAiTranslateExamples();
  const flipAnim = useRef(new Animated.Value(0)).current;
  const currentWord = module.words[currentIndex];
  const [favoriteIds, setFavoriteIds] = useState<string[]>([]);

  useEffect(() => {
    getFavorites()
      .then((list) => setFavoriteIds(list.map((f) => f.wordId)))
      .catch(() => {});
  }, []);

  const toggleFavorite = useCallback(async () => {
    if (!currentWord) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const { id, word } = currentWord;
    try {
      if (favoriteIds.includes(id)) {
        await removeFavorite(id);
        setFavoriteIds((ids) => ids.filter((x) => x !== id));
      } else {
        await addFavorite(id, word, module.id);
        setFavoriteIds((ids) => [...ids, id]);
      }
    } catch {
      // Not saved: the star stays as it was.
    }
  }, [currentWord, favoriteIds, module.id]);
  // Guards against a slow Gemini response landing on a different card
  // after the user has already moved to the next/previous word.
  const activeWordIdRef = useRef<string | undefined>(currentWord?.id);
  activeWordIdRef.current = currentWord?.id;

  /** Calls Gemini for a word. Returns null on failure or unusable output.
   * It does NOT save anything: the caller decides whether the result is
   * good enough to replace what is stored on the device. */
  const generateExplanation = useCallback(async (word: SeedWord, avoid: string[] = []): Promise<Explanation | null> => {
    try {
      const memory = await buildMemorySnapshot();
      const result = await wordMutation.mutateAsync({ data: { word: word.word, userMemory: memory, avoid } });
      const raw = result as Partial<Explanation>;
      const examples = cleanStrings(raw.examples);
      if (examples.length === 0) return null;
      return {
        definition: typeof raw.definition === 'string' ? raw.definition : '',
        arabicTranslation: typeof raw.arabicTranslation === 'string' ? raw.arabicTranslation : '',
        pronunciation: typeof raw.pronunciation === 'string' ? raw.pronunciation : '',
        examples,
        exampleTranslations: cleanStrings(raw.exampleTranslations),
        tip: typeof raw.tip === 'string' && raw.tip.trim() ? raw.tip : null,
        senseKey: getSenseKey(word.word),
      };
    } catch {
      return null;
    }
  }, [buildMemorySnapshot, wordMutation]);

  /** Adds Arabic translations to sentences that have none (older stored words,
   * or a response where Gemini skipped them). The sentences stay unchanged. */
  const fillTranslations = useCallback(async (wordId: string, base: Explanation) => {
    try {
      const shown = base.examples.slice(0, 2);
      const res = await translateMutation.mutateAsync({ data: { sentences: shown } });
      const translations = cleanStrings(res?.translations);
      if (translations.length < shown.length) return;

      // Don't overwrite sentences that were regenerated while we were waiting.
      const latest = await getCachedWordExplanation(wordId);
      if (latest && latest.examples[0] !== base.examples[0]) return;

      await saveWordExplanation(wordId, { ...base, exampleTranslations: translations });
      if (activeWordIdRef.current === wordId) {
        setExplanation((prev) =>
          prev && prev.examples[0] === base.examples[0]
            ? { ...prev, exampleTranslations: translations }
            : prev
        );
      }
    } catch {
      // Translation is a bonus: the English sentences are already usable.
    }
  }, [translateMutation]);

  const fallbackExplanation = (word: SeedWord): Explanation => ({
    definition: word.definition,
    arabicTranslation: word.arabicTranslation,
    pronunciation: '',
    // No template sentences: they read as nonsense for many words.
    examples: [],
    tip: null,
  });

  const handleReveal = useCallback(async () => {
    if (phase !== 'word' || !currentWord) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    Animated.timing(flipAnim, { toValue: 1, duration: 400, useNativeDriver: true }).start();
    setPhase('reveal');
    setShowTranslation(false);

    const wordId = currentWord.id;

    // Nabih Recall: a word presented for learning is enrolled automatically
    // (deduplicated by word, local only, never blocks the lesson).
    void enrollRecallWord({
      wordId,
      word: currentWord.word,
      meaning: currentWord.arabicTranslation,
      context: module.id,
    });

    // 1) Reuse sentences already generated and stored on the device.
    const cached = await getCachedWordExplanation(wordId);
    if (cached && cached.senseKey === getSenseKey(currentWord.word)) {
      if (activeWordIdRef.current === wordId) setExplanation(cached);
      // Older stored words have no Arabic translation yet: add it once.
      if (!hasTranslations(cached)) void fillTranslations(wordId, cached);
      return;
    }

    // 2) First time, or stored for an unspecified sense: generate, then store.
    const generated = await generateExplanation(currentWord);
    if (generated) {
      try { await saveWordExplanation(wordId, generated); } catch { /* still show it */ }
    }
    if (activeWordIdRef.current !== wordId) return;
    // Fallback is shown but NOT stored, so the next visit retries Gemini.
    setExplanation(generated ?? cached ?? fallbackExplanation(currentWord));
    if (generated && !hasTranslations(generated)) void fillTranslations(wordId, generated);
  }, [phase, currentWord, module.id, generateExplanation, fillTranslations]);

  /** ↺ — asks Gemini for new sentences. The stored sentences are replaced
   * ONLY if the new ones are usable and different; otherwise the previous
   * sentences stay on screen and on the device. */
  const handleRegenerate = useCallback(async () => {
    if (!currentWord || regenerating || phase !== 'reveal' || !explanation) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const wordId = currentWord.id;
    const previous = explanation;
    setRegenNotice(null);
    setRegenerating(true);

    const seen = shownSentences.get(wordId) ?? new Set<string>();
    previous.examples.forEach((s) => seen.add(s));
    shownSentences.set(wordId, seen);
    const generated = await generateExplanation(currentWord, [...seen]);
    let finalExp: Explanation = previous;
    let notice: string | null = REGEN_FAILED_MSG;

    if (generated && isBetterExplanation(generated, previous)) {
      try {
        await saveWordExplanation(wordId, generated);
        finalExp = generated;
        notice = null;
        // Keep the sentences that were on the card so the user can go back.
        const stack = sentenceUndoStack.get(wordId) ?? [];
        stack.push(previous);
        if (stack.length > MAX_UNDO_PER_WORD) stack.shift();
        sentenceUndoStack.set(wordId, stack);
      } catch {
        // Could not store the new ones: keep the old ones everywhere.
      }
    }

    setRegenerating(false);
    setStackVersion((v) => v + 1);
    if (activeWordIdRef.current !== wordId) return;
    setExplanation(finalExp);
    setRegenNotice(notice);
    if (finalExp !== previous && !hasTranslations(finalExp)) void fillTranslations(wordId, finalExp);
  }, [currentWord, regenerating, phase, explanation, generateExplanation, fillTranslations]);

  /** Undo — restores the previous sentences from this session's history.
   * Local only: no Gemini call. The restored sentences are also written back
   * to the device so they remain the "last displayed" after a restart. */
  const handleUndo = useCallback(async () => {
    if (!currentWord || regenerating || phase !== 'reveal') return;
    const wordId = currentWord.id;
    const stack = sentenceUndoStack.get(wordId);
    if (!stack || stack.length === 0) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);

    const restored = stack[stack.length - 1];
    try {
      await saveWordExplanation(wordId, restored);
    } catch {
      return; // could not persist: keep everything as it is
    }
    stack.pop();
    if (stack.length === 0) sentenceUndoStack.delete(wordId);
    setStackVersion((v) => v + 1);
    setRegenNotice(null);
    if (activeWordIdRef.current === wordId) setExplanation(restored);
  }, [currentWord, regenerating, phase]);

  // The "restored previous sentences" notice disappears by itself.
  useEffect(() => {
    if (!regenNotice) return;
    const t = setTimeout(() => setRegenNotice(null), 4000);
    return () => clearTimeout(t);
  }, [regenNotice]);

  const handleNext = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    flipAnim.setValue(0);
    setExplanation(null);
    setPhase('word');
    setShowTranslation(false);
    setRegenerating(false);
    setRegenNotice(null);
    if (currentIndex + 1 >= module.words.length) {
      onDone();
    } else {
      setCurrentIndex((i) => i + 1);
    }
  }, [currentIndex, module.words.length, onDone]);

  const handlePrev = useCallback(async () => {
    if (currentIndex <= 0) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const prevWord = module.words[currentIndex - 1];
    activeWordIdRef.current = prevWord.id;
    setRegenerating(false);
    setRegenNotice(null);
    setShowTranslation(false);
    setCurrentIndex(currentIndex - 1);

    // A word the user has already seen reopens instantly from local storage.
    const cached = await getCachedWordExplanation(prevWord.id);
    if (cached && activeWordIdRef.current === prevWord.id) {
      flipAnim.setValue(1);
      setExplanation(cached);
      setPhase('reveal');
    } else {
      flipAnim.setValue(0);
      setExplanation(null);
      setPhase('word');
    }
  }, [currentIndex, module.words]);

  const flipStyle = {
    transform: [{ rotateY: flipAnim.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }],
  };

  const showNext = phase === 'reveal' && !wordMutation.isPending && !!explanation;
  const showPrev = currentIndex > 0;
  const canUndo = !!currentWord && (sentenceUndoStack.get(currentWord.id)?.length ?? 0) > 0;

  return (
    <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 20 }]} showsVerticalScrollIndicator={false}>
      <Text style={[styles.stageCounter, { color: theme.textSecondary }]}>
        كلمة {currentIndex + 1} من {module.words.length}
      </Text>
      <Pressable
        onPress={handleReveal}
        // بعد القلب لا تلتقط البطاقة اللمس، فيعمل الضغط المطوّل للنسخ على النصوص
        disabled={phase !== 'word'}
        accessible={phase === 'word'}
        style={styles.cardContainer}
      >
        <Animated.View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }, phase === 'word' ? {} : flipStyle]}>
          {phase === 'word' ? (
            <View style={styles.cardFront}>
              <View style={styles.wordTitleRow}>
                <EnText selectable style={[styles.wordText, { color: theme.text }]}>{currentWord?.word}</EnText>
                <SpeakButton text={currentWord?.word} id={`word-${currentWord?.id}`} size={18} />
              </View>
              <Text style={[styles.tapHint, { color: theme.muted }]}>اضغط لرؤية المعنى</Text>
              <View style={[styles.tapIcon, { borderColor: theme.border }]}>
                <Feather name="eye" size={20} color={theme.primary} />
              </View>
            </View>
          ) : (
            <View style={styles.cardBack}>
              {wordMutation.isPending && !regenerating ? (
                <ActivityIndicator size="large" color={theme.primary} />
              ) : explanation ? (
                <>
                  <View style={styles.cardControls}>
                    <View style={styles.cardControlsGroup}>
                      <Pressable
                        onPress={toggleFavorite}
                        hitSlop={10}
                        accessibilityLabel={favoriteIds.includes(currentWord?.id ?? '') ? 'إزالة من المفضلة' : 'إضافة إلى المفضلة'}
                        style={[styles.eyeBtn, {
                          backgroundColor: favoriteIds.includes(currentWord?.id ?? '') ? theme.primary : theme.primarySoft,
                        }]}
                      >
                        <Feather
                          name="star"
                          size={16}
                          color={favoriteIds.includes(currentWord?.id ?? '') ? '#FFFFFF' : theme.primary}
                        />
                      </Pressable>
                      <Pressable
                        onPress={handleRegenerate}
                        disabled={regenerating}
                        hitSlop={10}
                        accessibilityLabel="توليد جمل جديدة"
                        style={[styles.regenBtn, { backgroundColor: theme.primarySoft, opacity: regenerating ? 0.6 : 1 }]}
                      >
                        {regenerating ? (
                          <ActivityIndicator size="small" color={theme.primary} />
                        ) : (
                          <Feather name="rotate-ccw" size={16} color={theme.primary} />
                        )}
                      </Pressable>
                      {canUndo && (
                        <Pressable
                          onPress={handleUndo}
                          disabled={regenerating}
                          hitSlop={10}
                          accessibilityLabel="العودة إلى الجمل السابقة"
                          style={[styles.undoBtn, { backgroundColor: theme.primarySoft, opacity: regenerating ? 0.6 : 1 }]}
                        >
                          <Feather name="corner-up-left" size={16} color={theme.primary} />
                        </Pressable>
                      )}
                    </View>
                    <Pressable
                      onPress={() => {
                        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                        setShowTranslation((v) => !v);
                      }}
                      hitSlop={10}
                      accessibilityLabel={showTranslation ? 'إخفاء الترجمة' : 'إظهار الترجمة'}
                      style={[styles.eyeBtn, { backgroundColor: theme.primarySoft }]}
                    >
                      <Feather name={showTranslation ? 'eye' : 'eye-off'} size={16} color={theme.primary} />
                    </Pressable>
                  </View>
                  <View style={styles.wordTitleRow}>
                    <EnText selectable style={[styles.wordBack, { color: theme.text }]}>{currentWord?.word}</EnText>
                    <SpeakButton text={currentWord?.word} id={`word-${currentWord?.id}`} size={18} />
                  </View>
                  {!!explanation.pronunciation && (
                    <View style={[styles.pronunciationBadge, { backgroundColor: theme.primarySoft }]}>
                      <Feather name="volume-2" size={14} color={theme.primary} />
                      <Text style={[styles.pronunciationText, { color: theme.primary }]}>{explanation.pronunciation}</Text>
                    </View>
                  )}
                  {showTranslation && (
                    <Text selectable style={[styles.arabicTrans, { color: theme.primary }]}>{explanation.arabicTranslation}</Text>
                  )}
                  <EnText selectable style={[styles.definition, { color: theme.textSecondary }]}>{explanation.definition}</EnText>
                  {explanation.examples.slice(0, 2).map((ex, i) => (
                    <View key={`${ex}-${i}`} style={[styles.exampleRow, { borderLeftColor: theme.primary, opacity: regenerating ? 0.4 : 1 }]}>
                      <View style={styles.exampleBody}>
                        <EnText selectable style={[styles.exampleText, { color: theme.text }]}>"{ex}"</EnText>
                        {showTranslation && !!explanation.exampleTranslations?.[i] && (
                          <Text selectable style={[styles.exampleTranslation, { color: theme.textSecondary }]}>
                            {explanation.exampleTranslations[i]}
                          </Text>
                        )}
                      </View>
                      <SpeakButton text={ex} id={`ex-${currentWord?.id}-${i}-${ex.length}`} />
                    </View>
                  ))}
                  {hasTatoebaExample(currentWord?.word ?? '', explanation.examples.slice(0, 2)) && (
                    <Text style={[styles.sourceCredit, { color: theme.muted }]}>{TATOEBA_CREDIT}</Text>
                  )}
                  {explanation.tip && (
                    <View style={[styles.tipBox, { backgroundColor: theme.primarySoft }]}>
                      <Text selectable style={[styles.tipText, { color: theme.primary }]}>💡 {isolateLatin(explanation.tip)}</Text>
                    </View>
                  )}
                </>
              ) : (
                <ActivityIndicator size="large" color={theme.primary} />
              )}
            </View>
          )}
        </Animated.View>
      </Pressable>

      {phase !== 'word' && !!currentWord && !!explanation && (
        <AskWordSheet
          key={currentWord.id}
          word={currentWord.word}
          meaning={explanation.arabicTranslation ?? ''}
        />
      )}

      {!!regenNotice && (
        <View style={[styles.regenNotice, { backgroundColor: theme.warningSoft, borderColor: theme.warning }]}>
          <Feather name="info" size={14} color={theme.warning} />
          <Text style={[styles.regenNoticeText, { color: theme.warning }]}>{regenNotice}</Text>
        </View>
      )}

      {(showPrev || showNext) && (
        <View style={styles.navRow}>
          {showPrev && (
            <Pressable
              disabled={regenerating}
              style={({ pressed }) => [
                styles.navBtn, styles.prevBtn,
                { borderColor: theme.border, backgroundColor: theme.surface, opacity: regenerating ? 0.5 : pressed ? 0.8 : 1 },
              ]}
              onPress={handlePrev}
            >
              <Feather name="arrow-right" size={18} color={theme.text} />
              <Text style={[styles.nextBtnText, { color: theme.text }]}>السابق</Text>
            </Pressable>
          )}
          {showNext && (
            <Pressable
              disabled={regenerating}
              style={({ pressed }) => [
                styles.navBtn,
                { backgroundColor: theme.primary, opacity: regenerating ? 0.5 : pressed ? 0.9 : 1 },
              ]}
              onPress={handleNext}
            >
              <Text style={styles.nextBtnText}>
                {currentIndex + 1 >= module.words.length ? 'ابدأ التدريب' : 'التالي'}
              </Text>
              <Feather name="arrow-left" size={18} color="#FFFFFF" />
            </Pressable>
          )}
        </View>
      )}
    </ScrollView>
  );
}

// ─── Stage 2: Practice ─────────────────────────────────────────────────────────

function PracticeStage({
  theme, module, insets, buildMemorySnapshot, onDone,
}: {
  theme: any; module: Module; insets: any;
  buildMemorySnapshot: () => Promise<any>; onDone: () => void;
}) {
  const [loading, setLoading] = useState(true);
  const [exercises, setExercises] = useState<PracticeExercise[]>([]);
  const [index, setIndex] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [textAnswer, setTextAnswer] = useState('');
  const [reorderTokens, setReorderTokens] = useState<string[]>([]);
  const [reorderPicked, setReorderPicked] = useState<string[]>([]);
  const [feedback, setFeedback] = useState<'correct' | 'incorrect' | null>(null);
  const exerciseGenMutation = useAiExerciseGenerate();

  useEffect(() => {
    let cancelled = false;
    async function build() {
      setLoading(true);
      const dbWords = await getWordsByIds(module.words.map((w) => w.id));
      let set = buildPracticeSet(dbWords);

      // Only fall back to Gemini for the few words that couldn't get a
      // locally-built exercise (e.g. Learn stage failed offline).
      const missing = wordsNeedingAiFallback(dbWords);
      if (ENABLE_AI_EXERCISE_FALLBACK && missing.length > 0) {
        try {
          const memory = await buildMemorySnapshot();
          const res = await exerciseGenMutation.mutateAsync({
            data: {
              moduleTitle: module.title,
              targetWords: missing.map((w) => w.word),
              grammarFocus: module.grammarFocus,
              userMemory: memory,
            },
          });
          const adapted = res.exercises.map((ex, i) => adaptAiExercise(ex, missing[i % missing.length]?.id ?? 'ai-fallback', i));
          set = [...set, ...adapted];
        } catch {
          // Offline and no cached explanation for these words — skip them for practice.
        }
      }

      if (!cancelled) {
        setExercises(set);
        setLoading(false);
      }
    }
    build();
    return () => {
      cancelled = true;
    };
  }, [module]);

  const current = exercises[index];

  useEffect(() => {
    if (current?.type === 'reorder' && current.tokens) {
      setReorderTokens(current.tokens);
      setReorderPicked([]);
    }
  }, [current?.id]);

  const advance = useCallback(() => {
    setSelected(null);
    setTextAnswer('');
    setFeedback(null);
    if (index + 1 >= exercises.length) {
      onDone();
    } else {
      setIndex((i) => i + 1);
    }
  }, [index, exercises.length, onDone]);

  const submitChoice = useCallback((choice: string) => {
    if (feedback || !current) return;
    setSelected(choice);
    const isCorrect = checkAnswer(current, choice);
    setFeedback(isCorrect ? 'correct' : 'incorrect');
    Haptics.notificationAsync(isCorrect ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning);
    setTimeout(advance, 1100);
  }, [current, feedback, advance]);

  const submitText = useCallback(() => {
    if (feedback || !current || !textAnswer.trim()) return;
    const isCorrect = checkAnswer(current, textAnswer);
    setFeedback(isCorrect ? 'correct' : 'incorrect');
    Haptics.notificationAsync(isCorrect ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning);
    setTimeout(advance, 1400);
  }, [current, feedback, textAnswer, advance]);

  const submitReorder = useCallback(() => {
    if (feedback || !current) return;
    const answer = reorderPicked.join(' ');
    const isCorrect = checkAnswer(current, answer);
    setFeedback(isCorrect ? 'correct' : 'incorrect');
    Haptics.notificationAsync(isCorrect ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning);
    setTimeout(advance, 1400);
  }, [current, feedback, reorderPicked, advance]);

  if (loading) {
    return (
      <View style={[styles.container, { alignItems: 'center', justifyContent: 'center' }]}>
        <ActivityIndicator size="large" color={theme.primary} />
        <Text style={{ color: theme.textSecondary, marginTop: 12 }}>تحضير التمارين...</Text>
      </View>
    );
  }

  if (exercises.length === 0 || !current) {
    return (
      <View style={[styles.container, { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24 }]}>
        <Text style={{ color: theme.textSecondary, textAlign: 'center', marginBottom: 16 }}>
          تعذّر تحضير تمارين الآن (تحقق من الاتصال بالإنترنت). يمكنك المتابعة للكتابة.
        </Text>
        <Pressable style={[styles.nextBtn, { backgroundColor: theme.primary }]} onPress={onDone}>
          <Text style={styles.nextBtnText}>متابعة</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 20 }]} showsVerticalScrollIndicator={false}>
      <Text style={[styles.stageCounter, { color: theme.textSecondary }]}>
        تمرين {index + 1} من {exercises.length}
      </Text>

      <View style={[styles.exerciseCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text style={[styles.exerciseTypeLabel, { color: theme.primary }]}>{exerciseTypeLabel(current.type)}</Text>
        <Text style={[styles.exercisePrompt, { color: theme.text }]}>{current.prompt}</Text>
        {(current.type === 'listen-choose' || current.type === 'listen-type') && (
          <View style={{ alignItems: 'center' }}>
            <SpeakButton text={current.word} id={`listen-${current.id}`} size={28} />
          </View>
        )}

        {(current.type === 'choose-meaning' || current.type === 'match' || current.type === 'listen-choose' || current.type === 'spelling') && current.options && (
          <View style={styles.optionsWrap}>
            {current.options.map((opt) => {
              const isSelected = selected === opt;
              const isCorrectOpt = feedback && opt === current.correctAnswer;
              const isWrongSelected = feedback === 'incorrect' && isSelected;
              return (
                <Pressable
                  key={opt}
                  onPress={() => submitChoice(opt)}
                  disabled={!!feedback}
                  style={[
                    styles.optionBtn,
                    {
                      backgroundColor: isCorrectOpt ? theme.successSoft : isWrongSelected ? theme.dangerSoft : theme.background,
                      borderColor: isCorrectOpt ? theme.success : isWrongSelected ? theme.danger : theme.border,
                    },
                  ]}
                >
                  <Text style={[styles.optionText, { color: isCorrectOpt ? theme.success : isWrongSelected ? theme.danger : theme.text }]}>{opt}</Text>
                </Pressable>
              );
            })}
          </View>
        )}

        {(current.type === 'fill-blank' || current.type === 'listen-type') && (
          <View style={{ gap: 12 }}>
            <TextInput
              style={[styles.textInput, { color: theme.text, borderColor: feedback ? (feedback === 'correct' ? theme.success : theme.danger) : theme.border }]}
              placeholder={current.type === 'listen-type' ? 'اكتب ما تسمعه...' : 'اكتب الكلمة المفقودة...'}
              placeholderTextColor={theme.muted}
              value={textAnswer}
              onChangeText={setTextAnswer}
              editable={!feedback}
              autoCapitalize="none"
              onSubmitEditing={submitText}
            />
            {!feedback && (
              <Pressable style={[styles.checkBtn, { backgroundColor: theme.primary }]} onPress={submitText}>
                <Text style={styles.nextBtnText}>تحقق</Text>
              </Pressable>
            )}
            {feedback === 'incorrect' && (
              <Text style={{ color: theme.danger, textAlign: 'right' }}>الإجابة الصحيحة: {current.correctAnswer}</Text>
            )}
          </View>
        )}

        {current.type === 'reorder' && (
          <View style={{ gap: 12 }}>
            <View style={[styles.reorderTarget, { borderColor: theme.border, backgroundColor: theme.background }]}>
              <Text style={{ color: theme.text, fontSize: 16 }}>{reorderPicked.join(' ') || ' '}</Text>
            </View>
            <View style={styles.optionsWrap}>
              {reorderTokens.map((tok, i) => {
                const used = reorderPicked.includes(tok) && reorderPicked.indexOf(tok) < reorderPicked.length;
                return (
                  <Pressable
                    key={`${tok}-${i}`}
                    disabled={!!feedback || reorderPicked.includes(tok)}
                    onPress={() => setReorderPicked((p) => [...p, tok])}
                    style={[styles.chip, { backgroundColor: theme.background, borderColor: theme.border, opacity: reorderPicked.includes(tok) ? 0.35 : 1 }]}
                  >
                    <Text style={{ color: theme.text }}>{tok}</Text>
                  </Pressable>
                );
              })}
            </View>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Pressable style={[styles.checkBtn, { flex: 1, backgroundColor: theme.border }]} onPress={() => setReorderPicked([])} disabled={!!feedback}>
                <Text style={[styles.nextBtnText, { color: theme.text }]}>مسح</Text>
              </Pressable>
              <Pressable style={[styles.checkBtn, { flex: 1, backgroundColor: theme.primary }]} onPress={submitReorder} disabled={!!feedback || reorderPicked.length === 0}>
                <Text style={styles.nextBtnText}>تحقق</Text>
              </Pressable>
            </View>
            {feedback === 'incorrect' && (
              <Text style={{ color: theme.danger, textAlign: 'right' }}>الإجابة الصحيحة: {current.correctAnswer}</Text>
            )}
          </View>
        )}

        {feedback && (
          <View style={[styles.feedbackBadge, { backgroundColor: feedback === 'correct' ? theme.successSoft : theme.dangerSoft }]}>
            <Feather name={feedback === 'correct' ? 'check-circle' : 'x-circle'} size={16} color={feedback === 'correct' ? theme.success : theme.danger} />
            <Text style={{ color: feedback === 'correct' ? theme.success : theme.danger, fontFamily: 'Inter_600SemiBold' }}>
              {feedback === 'correct' ? 'صحيح!' : 'غير صحيح'}
            </Text>
          </View>
        )}
      </View>
    </ScrollView>
  );
}

// The AI fallback produces fill-blank / reorder questions, which are hidden now.
// Enable again together with the classic mode.
const ENABLE_AI_EXERCISE_FALLBACK = false;

function exerciseTypeLabel(type: PracticeExercise['type']): string {
  switch (type) {
    case 'choose-meaning': return 'اختر المعنى الصحيح';
    case 'match': return 'اختر الكلمة الصحيحة';
    case 'listen-choose': return 'استمع واختر المعنى';
    case 'spelling': return 'اختر الكتابة الصحيحة';
    case 'listen-type': return 'استمع واكتب الكلمة';
    case 'fill-blank': return 'أكمل الفراغ';
    case 'reorder': return 'رتّب الجملة';
  }
}

function adaptAiExercise(
  ex: { type: string; question: string; options: string[] | null; answer: string },
  wordId: string,
  i: number
): PracticeExercise {
  if (ex.type === 'multiple-choice' && ex.options) {
    return { id: `ai-${i}`, type: 'choose-meaning', wordId, word: ex.answer, prompt: ex.question, options: ex.options, correctAnswer: ex.answer };
  }
  if (ex.type === 'reorder') {
    return { id: `ai-${i}`, type: 'reorder', wordId, word: ex.answer, prompt: 'رتب الكلمات لتكوين جملة صحيحة', tokens: ex.question.split(/\s+/), correctAnswer: ex.answer };
  }
  // fill-blank or translate both render as a text-input question.
  return { id: `ai-${i}`, type: 'fill-blank', wordId, word: ex.answer, prompt: ex.question, correctAnswer: ex.answer };
}

// ─── Stage 3: Writing ──────────────────────────────────────────────────────────

function WritingStage({
  theme, module, insets, buildMemorySnapshot, onDone,
}: {
  theme: any; module: Module; insets: any;
  buildMemorySnapshot: () => Promise<any>; onDone: () => void;
}) {
  const [sentence, setSentence] = useState('');
  const [results, setResults] = useState<SentenceResult[]>([]);
  const [offlineMsg, setOfflineMsg] = useState<string | null>(null);
  const { recordSentenceWritten } = useApp();
  const correctMutation = useAiSentenceCorrect();

  const targetWords = useMemo(() => module.words.map((w) => w.word.toLowerCase()), [module]);

  const handleSubmit = useCallback(async () => {
    const text = sentence.trim();
    if (!text || correctMutation.isPending || results.length >= MAX_SENTENCES) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setOfflineMsg(null);

    try {
      const memory = await buildMemorySnapshot();
      const res = await correctMutation.mutateAsync({ data: { sentence: text, userMemory: memory } });
      setResults((prev) => [...prev, { sentence: text, correctedText: res.correctedText, explanation: res.explanation, isCorrect: res.isCorrect }]);
      await recordSentenceWritten();

      // Credit any of today's target words used in this sentence.
      const lower = text.toLowerCase();
      for (const w of module.words) {
        if (targetWords.includes(w.word.toLowerCase()) && new RegExp(`\\b${w.word}\\b`, 'i').test(lower)) {
          await recordWordUsedInSentence(w.id);
        }
      }

      setSentence('');
      Haptics.notificationAsync(res.isCorrect ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning);
    } catch {
      setOfflineMsg('أنت غير متصل الآن. حاول مرة أخرى عند عودة الاتصال.');
    }
  }, [sentence, correctMutation, buildMemorySnapshot, recordSentenceWritten, results.length, module, targetWords]);

  const canFinish = results.length >= MIN_SENTENCES;

  return (
    <KeyboardAwareScrollView
      contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 24 }]}
      bottomOffset={20}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      <Text style={[styles.stageCounter, { color: theme.textSecondary }]}>
        اكتب {MIN_SENTENCES} إلى {MAX_SENTENCES} جمل باستخدام كلمات اليوم ({results.length}/{MAX_SENTENCES})
      </Text>

      <View style={[styles.wordChipsRow]}>
        {module.words.map((w) => (
          <View key={w.id} style={[styles.wordTag, { backgroundColor: theme.primarySoft }]}>
            <EnText style={[styles.wordTagText, { color: theme.primary }]}>{w.word}</EnText>
          </View>
        ))}
      </View>

      {results.length < MAX_SENTENCES && (
        <View style={[styles.inputSection, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <TextInput
            style={[styles.textInput, { color: theme.text, borderColor: theme.border, minHeight: 90 }]}
            placeholder="I felt very happy when I received the gift..."
            placeholderTextColor={theme.muted}
            value={sentence}
            onChangeText={setSentence}
            multiline
            maxLength={300}
            autoCapitalize="sentences"
          />
          <Pressable
            style={[styles.checkBtn, { backgroundColor: sentence.trim() ? theme.primary : theme.border }]}
            onPress={handleSubmit}
            disabled={!sentence.trim() || correctMutation.isPending}
          >
            {correctMutation.isPending ? <ActivityIndicator size="small" color="#FFFFFF" /> : (
              <Text style={[styles.nextBtnText, { color: sentence.trim() ? '#FFFFFF' : theme.muted }]}>صحّح مع نبيه</Text>
            )}
          </Pressable>
        </View>
      )}

      {offlineMsg && (
        <View style={[styles.offlineBox, { backgroundColor: theme.warningSoft, borderColor: theme.warning }]}>
          <Feather name="wifi-off" size={16} color={theme.warning} />
          <Text style={{ color: theme.warning, flex: 1, textAlign: 'right' }}>{offlineMsg}</Text>
        </View>
      )}

      {results.map((r, i) => (
        <View key={i} style={[styles.resultCard, { backgroundColor: theme.surface, borderColor: r.isCorrect ? theme.success : theme.warning }]}>
          <EnText selectable style={[styles.definition, { color: theme.muted }]}>{r.sentence}</EnText>
          {!r.isCorrect && (
            <>
              <Text style={{ color: theme.text, fontFamily: 'Inter_600SemiBold' }}>{r.correctedText}</Text>
              <Text style={{ color: theme.textSecondary, textAlign: 'right' }}>{r.explanation}</Text>
            </>
          )}
          {r.isCorrect && <Text style={{ color: theme.success, fontFamily: 'Inter_600SemiBold' }}>ممتاز! ✓</Text>}
        </View>
      ))}

      <Pressable
        style={[styles.nextBtn, { backgroundColor: canFinish ? theme.primary : theme.border, marginTop: 8 }]}
        onPress={onDone}
        disabled={!canFinish}
      >
        <Text style={[styles.nextBtnText, { color: canFinish ? '#FFFFFF' : theme.muted }]}>
          {canFinish ? 'إنهاء الدرس' : `اكتب ${MIN_SENTENCES - results.length} جملة أخرى على الأقل`}
        </Text>
      </Pressable>
    </KeyboardAwareScrollView>
  );
}

// ─── Stage 4: Complete ──────────────────────────────────────────────────────────

function CompleteStage({
  theme, module, insets, lessonNumber,
}: {
  theme: any; module: Module; insets: any; lessonNumber: number | null;
}) {
  const [done, setDone] = useState(false);
  const [wasAlreadyCompleted, setWasAlreadyCompleted] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function finish() {
      // If this lesson was already finished before, the user is just
      // revisiting/practicing it again — don't touch SRS scheduling, word
      // mastery, or the journal a second time, so their progress on those
      // words (e.g. already-mastered words) isn't reset or overwritten.
      const alreadyCompleted = lessonNumber
        ? (await getCompletedLessons()).includes(lessonNumber)
        : false;

      if (!alreadyCompleted) {
        // First time completing this lesson: every word enters the
        // learned list (Nabih Recall handles the reviews).
        for (const w of module.words) {
          await completeInitialLearning(w.id);
        }
        const journal = await getTodayJournal();
        await upsertTodayJournal({
          wordsLearned: Array.from(new Set([...(journal?.wordsLearned ?? []), ...module.words.map((w) => w.word)])),
        });
        if (lessonNumber) {
          await markLessonCompleted(lessonNumber);
        }
      }

      if (!cancelled) {
        setWasAlreadyCompleted(alreadyCompleted);
        setDone(true);
      }
    }
    finish();
    return () => {
      cancelled = true;
    };
  }, [module]);

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={[styles.completeScroll, { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 40 }]}
      showsVerticalScrollIndicator={false}
    >
      <Text style={{ fontSize: 64 }}>{wasAlreadyCompleted ? '👏' : '🎉'}</Text>
      <Text style={[styles.completeTitle, { color: theme.text }]}>
        {wasAlreadyCompleted ? 'أحسنت في المراجعة!' : 'أحسنت!'}
      </Text>
      <Text style={[styles.completeSub, { color: theme.textSecondary }]}>
        {wasAlreadyCompleted
          ? `راجعت ${module.words.length} كلمة من هذا الدرس\nهذا لا يؤثر على جدول مراجعتك الذكي أو تقدّمك`
          : `أتممت مراحل التعلّم والتدريب والكتابة لكلمات اليوم\nدخلت ${module.words.length} كلمات في Nabih Recall`}
      </Text>
      <View style={[styles.completeWords, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        {module.words.map((w) => (
          <View key={w.id} style={[styles.wordTag, { backgroundColor: theme.primarySoft }]}>
            <EnText style={[styles.wordTagText, { color: theme.primary }]}>{w.word}</EnText>
          </View>
        ))}
      </View>

      <Pressable
        style={[styles.nextBtn, { backgroundColor: theme.primary, opacity: done ? 1 : 0.6 }]}
        disabled={!done}
        onPress={() => router.push('/(tabs)/conversation')}
      >
        <Feather name="message-circle" size={18} color="#FFFFFF" />
        <Text style={styles.nextBtnText}>ابدأ محادثة قصيرة مع نبيه</Text>
      </Pressable>
      <Pressable style={styles.secondaryBtn} onPress={() => router.back()}>
        <Text style={{ color: theme.textSecondary, fontFamily: 'Inter_500Medium' }}>العودة للرئيسية</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 20, paddingBottom: 12,
  },
  closeBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  headerCenter: { flex: 1, alignItems: 'center' },
  moduleTitle: { fontSize: 16, fontFamily: 'Inter_600SemiBold' },
  progress: { fontSize: 12, fontFamily: 'Inter_400Regular', marginTop: 2 },
  stagesRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingBottom: 16, gap: 4 },
  stageStepWrap: { flexDirection: 'row', alignItems: 'center' },
  stageDot: { width: 10, height: 10, borderRadius: 5 },
  stageLine: { width: 36, height: 2, marginHorizontal: 4 },
  scroll: { paddingHorizontal: 24, paddingTop: 12, gap: 20 },
  stageCounter: { fontSize: 13, fontFamily: 'Inter_500Medium', textAlign: 'center' },
  cardContainer: { alignItems: 'center' },
  card: {
    width: CARD_WIDTH, minHeight: 280, borderRadius: 20,
    borderWidth: 1, padding: 28,
    shadowColor: '#000', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08, shadowRadius: 16, elevation: 4,
  },
  cardFront: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16 },
  wordText: { fontSize: 44, fontFamily: 'Inter_700Bold', textAlign: 'center', flexShrink: 1 },
  wordTitleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, alignSelf: 'stretch' },
  tapHint: { fontSize: 14, fontFamily: 'Inter_400Regular' },
  tapIcon: {
    width: 44, height: 44, borderRadius: 22, borderWidth: 1,
    alignItems: 'center', justifyContent: 'center',
  },
  cardBack: { gap: 14 },
  wordBack: { fontSize: 28, fontFamily: 'Inter_700Bold', textAlign: 'center', flexShrink: 1 },
  pronunciationBadge: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    alignSelf: 'center', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14,
  },
  pronunciationText: { fontSize: 14, fontFamily: 'Inter_600SemiBold' },
  arabicTrans: { fontSize: 22, fontFamily: 'Inter_600SemiBold', textAlign: 'center' },
  definition: { fontSize: 14, fontFamily: 'Inter_400Regular', textAlign: 'right', lineHeight: 22 },
  exampleRow: { borderLeftWidth: 3, paddingLeft: 12, flexDirection: 'row', alignItems: 'center', gap: 8 },
  exampleBody: { flex: 1, gap: 4 },
  exampleText: { fontSize: 14, fontFamily: 'Inter_400Regular', fontStyle: 'italic', lineHeight: 20 },
  sourceCredit: { fontSize: 11, fontFamily: 'Inter_400Regular', textAlign: 'center' },
  exampleTranslation: { fontSize: 14, fontFamily: 'Inter_400Regular', lineHeight: 22, textAlign: 'right', writingDirection: 'rtl' },
  regenNotice: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, marginTop: 12,
  },
  regenNoticeText: { fontSize: 13, fontFamily: 'Inter_400Regular', flex: 1, textAlign: 'right' },
  tipBox: { padding: 12, borderRadius: colors.radius },
  tipText: { fontSize: 13, fontFamily: 'Inter_500Medium', textAlign: 'right' },
  nextBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 8, paddingVertical: 16, borderRadius: colors.radius,
  },
  nextBtnText: { color: '#FFFFFF', fontSize: 16, fontFamily: 'Inter_600SemiBold' },
  navRow: { flexDirection: 'row', gap: 12 },
  navBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 8, paddingVertical: 16, borderRadius: colors.radius,
  },
  prevBtn: { borderWidth: 1 },
  cardControls: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    direction: 'ltr',
  },
  cardControlsGroup: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  regenBtn: {
    width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center',
  },
  eyeBtn: {
    width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center',
  },
  undoBtn: {
    width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center',
  },
  secondaryBtn: { paddingVertical: 12, alignItems: 'center' },
  errorText: { textAlign: 'center', marginTop: 100, fontSize: 16 },
  completeWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24, gap: 16 },
  completeScroll: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24, gap: 16 },
  completeTitle: { fontSize: 36, fontFamily: 'Inter_700Bold' },
  completeSub: { fontSize: 16, fontFamily: 'Inter_400Regular', textAlign: 'center', lineHeight: 26 },
  completeWords: {
    flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center',
    borderWidth: 1, borderRadius: colors.radius, padding: 16,
  },
  wordTag: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16 },
  wordTagText: { fontSize: 14, fontFamily: 'Inter_600SemiBold' },

  // Practice stage
  exerciseCard: { borderWidth: 1, borderRadius: 20, padding: 20, gap: 16 },
  exerciseTypeLabel: { fontSize: 13, fontFamily: 'Inter_600SemiBold', textAlign: 'right' },
  exercisePrompt: { fontSize: 20, fontFamily: 'Inter_700Bold', textAlign: 'center', lineHeight: 30 },
  optionsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, justifyContent: 'center' },
  optionBtn: { borderWidth: 1.5, borderRadius: colors.radius, paddingHorizontal: 16, paddingVertical: 12, minWidth: '45%', alignItems: 'center' },
  optionText: { fontSize: 15, fontFamily: 'Inter_600SemiBold' },
  chip: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8 },
  reorderTarget: { minHeight: 48, borderWidth: 1, borderRadius: 12, padding: 12, justifyContent: 'center' },
  checkBtn: { borderRadius: colors.radius, paddingVertical: 14, alignItems: 'center' },
  feedbackBadge: { flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'center', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 16 },

  // Writing stage
  wordChipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center' },
  inputSection: { borderWidth: 1, borderRadius: colors.radius, padding: 16, gap: 12 },
  textInput: { borderWidth: 1, borderRadius: 10, padding: 14, fontSize: 16, fontFamily: 'Inter_400Regular', textAlignVertical: 'top' },
  offlineBox: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: colors.radius, padding: 12 },
  resultCard: { borderWidth: 1.5, borderRadius: colors.radius, padding: 14, gap: 6 },
});
