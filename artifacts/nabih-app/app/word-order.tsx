import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, I18nManager, Pressable, ScrollView, StyleSheet, Text, useColorScheme, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import colors from '@/constants/colors';
import { TATOEBA_CREDIT } from '@/src/db/examples';
import {
  applyAnswer, loadLearnedWords, loadState, nextPuzzle, saveState, type Puzzle, type State,
} from '@/src/db/wordOrder';

export default function WordOrderScreen() {
  const insets = useSafeAreaInsets();
  const theme = useColorScheme() === 'dark' ? colors.dark : colors.light;
  const state = useRef<State | null>(null);
  const learned = useRef(new Set<string>());
  const [loading, setLoading] = useState(true);
  const [puzzle, setPuzzle] = useState<Puzzle | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const [result, setResult] = useState<boolean | null>(null);

  const next = useCallback(() => {
    setPicked([]);
    setResult(null);
    setPuzzle(nextPuzzle(state.current!, learned.current));
  }, []);

  useEffect(() => {
    Promise.all([loadState(), loadLearnedWords()])
      .then(([s, w]) => { state.current = s; learned.current = w; next(); })
      .finally(() => setLoading(false));
  }, [next]);

  const need = puzzle ? puzzle.words.length - puzzle.given : 0;
  const textOf = (id: number) => puzzle!.tiles.find((t) => t.id === id)!.text;

  const check = () => {
    if (!puzzle) return;
    const answer = [...puzzle.words.slice(0, puzzle.given), ...picked.map(textOf)];
    const ok = answer.join(' ').toLowerCase() === puzzle.words.join(' ').toLowerCase();
    state.current = applyAnswer(state.current!, puzzle, ok);
    saveState(state.current);
    setResult(ok);
    Haptics.notificationAsync(ok ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning);
  };

  const row = { flexDirection: I18nManager.isRTL ? 'row-reverse' : 'row' } as const;
  const chip = [styles.chip, { backgroundColor: theme.surface, borderColor: theme.cardBorder }];
  const level = (state.current?.skill ?? 5) < 6 ? 1 : (state.current?.skill ?? 5) < 9 ? 2 : 3;

  return (
    <ScrollView style={{ backgroundColor: theme.background }} contentContainerStyle={[styles.page, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 24 }]}>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} hitSlop={12} accessibilityLabel="إغلاق">
          <Feather name="x" size={24} color={theme.text} />
        </Pressable>
        <Text style={[styles.title, { color: theme.text }]}>رتّب الجملة، المستوى {level}</Text>
        <Text style={{ color: theme.primary }}>🔥 {state.current?.streak ?? 0}</Text>
      </View>

      {loading ? (
        <ActivityIndicator color={theme.primary} />
      ) : !puzzle ? (
        <Text style={[styles.center, { color: theme.text }]}>أكمل درساً واحداً على الأقل لتظهر لك جمل من كلماتك.</Text>
      ) : (
        <>
          {puzzle.isReview && <Text style={[styles.center, { color: theme.primary }]}>مراجعة جملة أخطأت فيها</Text>}
          <View style={[styles.wrap, styles.target, row, { borderColor: theme.cardBorder }]}>
            {puzzle.words.slice(0, puzzle.given).map((w, i) => (
              <View key={`g${i}`} style={[chip, { opacity: 0.6 }]}><Text style={[styles.word, { color: theme.text }]}>{w}</Text></View>
            ))}
            {picked.map((id) => (
              <Pressable key={id} disabled={result !== null} onPress={() => setPicked((p) => p.filter((x) => x !== id))} style={chip}>
                <Text style={[styles.word, { color: theme.text }]}>{textOf(id)}</Text>
              </Pressable>
            ))}
          </View>

          <View style={[styles.wrap, row]}>
            {puzzle.tiles.map((t) => {
              const used = picked.includes(t.id);
              return (
                <Pressable key={t.id} disabled={used || result !== null || picked.length >= need} onPress={() => setPicked((p) => [...p, t.id])} style={[chip, { opacity: used ? 0.25 : 1 }]}>
                  <Text style={[styles.word, { color: theme.text }]}>{t.text}</Text>
                </Pressable>
              );
            })}
          </View>

          {result !== null && (
            <View style={styles.feedback}>
              <Text style={[styles.center, { color: result ? theme.primary : theme.text }]}>
                {result ? 'ممتاز! ✓' : 'الجملة الأصلية:'}
              </Text>
              <Text selectable style={[styles.answer, { color: theme.text }]}>{puzzle.sentence}</Text>
              <Text style={[styles.credit, { color: theme.text }]}>{TATOEBA_CREDIT}</Text>
            </View>
          )}

          <Pressable
            disabled={result === null && picked.length < need}
            onPress={result === null ? check : next}
            style={[styles.button, { backgroundColor: theme.primary, opacity: result === null && picked.length < need ? 0.4 : 1 }]}
          >
            <Text style={styles.buttonText}>{result === null ? 'تحقق' : 'التالي'}</Text>
          </Pressable>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: 20, gap: 20, flexGrow: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: 17, fontFamily: 'Inter_700Bold' },
  center: { textAlign: 'center' },
  wrap: { flexWrap: 'wrap', gap: 8, justifyContent: 'center' },
  target: { minHeight: 110, borderBottomWidth: 2, paddingBottom: 12, alignContent: 'flex-start' },
  chip: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10 },
  word: { fontSize: 17 },
  feedback: { gap: 8 },
  answer: { fontSize: 18, textAlign: 'center', writingDirection: 'ltr' },
  credit: { fontSize: 11, textAlign: 'center', opacity: 0.5 },
  button: { borderRadius: 14, padding: 16, alignItems: 'center' },
  buttonText: { color: '#FFFFFF', fontSize: 16, fontFamily: 'Inter_700Bold' },
});
