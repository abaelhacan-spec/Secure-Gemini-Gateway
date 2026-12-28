import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, FlatList, Pressable, TextInput, useColorScheme } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import colors from '@/constants/colors';
import { EnText } from '@/components/EnText';
import { LESSON_CHUNKS, lessonIdFromNumber, getUnlockedLessonCount } from '@/src/db/lessons';

interface Hit {
  key: string;
  wordId: string;
  word: string;
  level: string;
  lessonNumber: number;
}

const MAX_RESULTS = 100;

// فهرس الكلمات في الدروس المفتوحة فقط (الدروس التي رقمها <= عدد الدروس المفتوحة).
function buildIndex(unlockedCount: number): Hit[] {
  return LESSON_CHUNKS.filter((chunk) => chunk.number <= unlockedCount).flatMap((chunk) =>
    chunk.words.map((w) => ({
      key: `${chunk.number}-${w.id}`,
      wordId: w.id,
      word: w.word,
      level: w.level,
      lessonNumber: chunk.number,
    }))
  );
}

function search(query: string, index: Hit[]): Hit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const starts: Hit[] = [];
  const contains: Hit[] = [];
  for (const h of index) {
    const w = h.word.toLowerCase();
    if (w.startsWith(q)) starts.push(h);
    else if (w.includes(q)) contains.push(h);
  }
  return [...starts, ...contains].slice(0, MAX_RESULTS);
}

export default function SearchScreen() {
  const insets = useSafeAreaInsets();
  const colorScheme = useColorScheme();
  const theme = colorScheme === 'dark' ? colors.dark : colors.light;
  const [query, setQuery] = useState('');
  const [unlockedCount, setUnlockedCount] = useState<number | null>(null);

  useEffect(() => {
    getUnlockedLessonCount().then(setUnlockedCount).catch(() => setUnlockedCount(0));
  }, []);

  const index = useMemo(() => (unlockedCount == null ? [] : buildIndex(unlockedCount)), [unlockedCount]);
  const results = useMemo(() => search(query, index), [query, index]);

  return (
    <View style={[styles.container, { backgroundColor: theme.background, paddingTop: insets.top + 12 }]}>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} hitSlop={10} accessibilityLabel="رجوع">
          <Feather name="arrow-right" size={24} color={theme.text} />
        </Pressable>
        <Text style={[styles.title, { color: theme.text }]}>بحث في الدروس المفتوحة</Text>
        <View style={{ width: 24 }} />
      </View>

      <View style={[styles.searchBar, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Feather name="search" size={16} color={theme.muted} />
        <TextInput
          style={[styles.searchInput, { color: theme.text }]}
          placeholder="اكتب كلمة إنجليزية..."
          placeholderTextColor={theme.muted}
          value={query}
          onChangeText={setQuery}
          autoCapitalize="none"
          autoCorrect={false}
          autoFocus
          returnKeyType="search"
        />
        {!!query && (
          <Pressable onPress={() => setQuery('')} hitSlop={10} accessibilityLabel="مسح">
            <Feather name="x" size={16} color={theme.muted} />
          </Pressable>
        )}
      </View>

      <FlatList
        data={results}
        keyExtractor={(item) => item.key}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 24 }]}
        ListEmptyComponent={
          <Text style={[styles.empty, { color: theme.textSecondary }]}>
            {!query.trim()
              ? 'ابدأ الكتابة للبحث في كلمات الدروس المفتوحة'
              : 'لا توجد نتائج في الدروس المفتوحة'}
          </Text>
        }
        renderItem={({ item }) => (
          <Pressable
            onPress={() =>
              router.push({
                pathname: '/lesson/[moduleId]',
                params: { moduleId: lessonIdFromNumber(item.lessonNumber), wordId: item.wordId },
              })
            }
            style={[styles.row, { backgroundColor: theme.surface, borderColor: theme.border }]}
          >
            <EnText style={[styles.word, { color: theme.text }]}>{item.word}</EnText>
            <View style={styles.meta}>
              <Text style={[styles.level, { color: theme.primary, backgroundColor: theme.primarySoft }]}>{item.level}</Text>
              <Text style={[styles.lesson, { color: theme.textSecondary }]}>الدرس {item.lessonNumber}</Text>
            </View>
          </Pressable>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, marginBottom: 16 },
  title: { fontSize: 18, fontFamily: 'Inter_700Bold' },
  searchBar: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    marginHorizontal: 20, paddingHorizontal: 14, height: 48,
    borderWidth: 1, borderRadius: colors.radius,
  },
  searchInput: { flex: 1, fontSize: 15, fontFamily: 'Inter_400Regular' },
  list: { paddingHorizontal: 20, paddingTop: 16, gap: 8 },
  empty: { textAlign: 'center', marginTop: 40, fontSize: 14, fontFamily: 'Inter_400Regular' },
  row: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    padding: 14, borderWidth: 1, borderRadius: colors.radius,
  },
  word: { fontSize: 16, fontFamily: 'Inter_600SemiBold' },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  level: { fontSize: 12, fontFamily: 'Inter_600SemiBold', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, overflow: 'hidden' },
  lesson: { fontSize: 12, fontFamily: 'Inter_400Regular' },
});
