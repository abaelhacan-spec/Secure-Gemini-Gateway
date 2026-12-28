import { EnText } from '@/components/EnText';
import { isolateLatin } from '@/src/ui/bidi';
import React, { useCallback, useState } from 'react';
import {
  View, Text, StyleSheet, FlatList, Pressable, TextInput, useColorScheme, Modal, ScrollView,
} from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import colors from '@/constants/colors';
import { SpeakButton } from '@/components/SpeakButton';
import { getCachedWordExplanation, type CachedWordExplanation } from '@/src/db/database';
import { getFavorites, removeFavorite, type Favorite } from '@/src/db/favorites';
import { hasTatoebaExample, TATOEBA_CREDIT } from '@/src/db/examples';

export default function FavoritesScreen() {
  const insets = useSafeAreaInsets();
  const colorScheme = useColorScheme();
  const theme = colorScheme === 'dark' ? colors.dark : colors.light;

  const [favorites, setFavorites] = useState<Favorite[]>([]);
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<Favorite | null>(null);
  const [details, setDetails] = useState<CachedWordExplanation | null>(null);

  const load = useCallback(async () => {
    try {
      setFavorites(await getFavorites());
    } catch {
      // Keep what is on screen.
    }
  }, []);

  // Reload every time the tab is opened, so new stars appear.
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const q = search.trim().toLowerCase();
  const filtered = q
    ? favorites.filter((f) => f.word.toLowerCase().includes(q) || (f.arabicTranslation ?? '').includes(q))
    : favorites;

  const openCard = async (f: Favorite) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setDetails(null);
    setOpen(f);
    try {
      setDetails(await getCachedWordExplanation(f.wordId)); // local only
    } catch {
      // The card still shows the word and its translation.
    }
  };

  const remove = async (f: Favorite) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    await removeFavorite(f.wordId);
    setOpen(null);
    load();
  };

  const examples = details?.examples.slice(0, 2) ?? [];

  return (
    <View style={[styles.container, { backgroundColor: theme.background }]}>
      <View style={[styles.header, { paddingTop: insets.top + 16, backgroundColor: theme.surface, borderBottomColor: theme.border }]}>
        <Text style={[styles.title, { color: theme.text }]}>المفضلة</Text>
        <Text style={[styles.sub, { color: theme.textSecondary }]}>{favorites.length} كلمة</Text>
        <View style={[styles.searchBar, { backgroundColor: theme.background, borderColor: theme.border }]}>
          <Feather name="search" size={16} color={theme.muted} />
          <TextInput
            style={[styles.searchInput, { color: theme.text }]}
            placeholder="ابحث عن كلمة..."
            placeholderTextColor={theme.muted}
            value={search}
            onChangeText={setSearch}
            textAlign="right"
          />
        </View>
      </View>

      <FlatList
        data={filtered}
        keyExtractor={(f) => f.wordId}
        contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 80 }]}
        showsVerticalScrollIndicator={false}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Feather name="star" size={40} color={theme.muted} />
            <Text style={[styles.emptyText, { color: theme.textSecondary }]}>
              {favorites.length === 0
                ? 'لا توجد كلمات مفضلة بعد\nاضغط النجمة في بطاقة الدرس'
                : 'لا توجد نتائج للبحث'}
            </Text>
          </View>
        }
        renderItem={({ item }) => (
          <Pressable
            onPress={() => openCard(item)}
            style={[styles.wordCard, { backgroundColor: theme.surface, borderColor: theme.border }]}
          >
            <View style={styles.wordRow}>
              <EnText style={[styles.wordText, { color: theme.text }]}>{item.word}</EnText>
              <SpeakButton text={item.word} id={`fav-${item.wordId}`} />
            </View>
            {!!item.arabicTranslation && (
              <Text style={[styles.wordAr, { color: theme.textSecondary }]}>{item.arabicTranslation}</Text>
            )}
          </Pressable>
        )}
      />

      <Modal visible={!!open} transparent animationType="fade" onRequestClose={() => setOpen(null)}>
        <View style={styles.backdrop}>
          {open && (
            <View style={[styles.sheet, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <View style={styles.sheetHeader}>
                <Pressable onPress={() => remove(open)} hitSlop={10} accessibilityLabel="إزالة من المفضلة">
                  <Feather name="trash-2" size={20} color={theme.danger} />
                </Pressable>
                <Pressable onPress={() => setOpen(null)} hitSlop={10} accessibilityLabel="إغلاق">
                  <Feather name="x" size={24} color={theme.text} />
                </Pressable>
              </View>
              <ScrollView contentContainerStyle={styles.sheetBody} showsVerticalScrollIndicator={false}>
                <View style={styles.wordRow}>
                  <EnText selectable style={[styles.bigWord, { color: theme.text }]}>{open.word}</EnText>
                  <SpeakButton text={open.word} id={`fav-card-${open.wordId}`} size={18} />
                </View>
                <Text selectable style={[styles.meaning, { color: theme.primary }]}>
                  {details?.arabicTranslation || open.arabicTranslation || ''}
                </Text>
                <EnText selectable style={[styles.definition, { color: theme.textSecondary }]}>
                  {details?.definition || open.definition || ''}
                </EnText>
                {examples.map((ex, i) => (
                  <View key={`${ex}-${i}`} style={[styles.example, { borderLeftColor: theme.primary }]}>
                    <EnText selectable style={[styles.exampleText, { color: theme.text }]}>"{ex}"</EnText>
                    {!!details?.exampleTranslations?.[i] && (
                      <Text selectable style={[styles.exampleTrans, { color: theme.textSecondary }]}>
                        {details.exampleTranslations[i]}
                      </Text>
                    )}
                    <SpeakButton text={ex} id={`fav-ex-${open.wordId}-${i}`} />
                  </View>
                ))}
                {hasTatoebaExample(open.word, examples) && (
                  <Text style={[styles.credit, { color: theme.muted }]}>{TATOEBA_CREDIT}</Text>
                )}
                {!!details?.tip && (
                  <Text selectable style={[styles.tip, { color: theme.primary, backgroundColor: theme.primarySoft }]}>
                    💡 {isolateLatin(details.tip)}
                  </Text>
                )}
              </ScrollView>
            </View>
          )}
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { paddingHorizontal: 20, paddingBottom: 16, gap: 10, borderBottomWidth: 1 },
  title: { fontSize: 26, fontFamily: 'Inter_700Bold', textAlign: 'right' },
  sub: { fontSize: 14, fontFamily: 'Inter_400Regular', textAlign: 'right' },
  searchBar: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    borderWidth: 1, borderRadius: colors.radius,
    paddingHorizontal: 14, paddingVertical: 10,
  },
  searchInput: { flex: 1, fontSize: 15, fontFamily: 'Inter_400Regular' },
  list: { paddingHorizontal: 16, paddingTop: 12, gap: 10 },
  empty: { alignItems: 'center', justifyContent: 'center', paddingTop: 80, gap: 16 },
  emptyText: { fontSize: 15, fontFamily: 'Inter_400Regular', textAlign: 'center', lineHeight: 24 },
  wordCard: { borderWidth: 1, borderRadius: colors.radius, padding: 14, gap: 6 },
  wordRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  wordText: { fontSize: 18, fontFamily: 'Inter_700Bold' },
  wordAr: { fontSize: 15, fontFamily: 'Inter_500Medium', textAlign: 'center' },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', padding: 20 },
  sheet: { borderWidth: 1, borderRadius: 20, padding: 20, gap: 12, maxHeight: '85%' },
  sheetHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  sheetBody: { gap: 14 },
  bigWord: { fontSize: 30, fontFamily: 'Inter_700Bold' },
  meaning: { fontSize: 20, fontFamily: 'Inter_600SemiBold', textAlign: 'center' },
  definition: { fontSize: 14, fontFamily: 'Inter_400Regular', textAlign: 'center', lineHeight: 22 },
  example: { borderLeftWidth: 3, paddingLeft: 12, gap: 6, alignItems: 'flex-start' },
  exampleText: { fontSize: 15, fontFamily: 'Inter_500Medium', lineHeight: 24 },
  exampleTrans: { alignSelf: 'stretch', fontSize: 14, fontFamily: 'Inter_400Regular', lineHeight: 22, textAlign: 'right', writingDirection: 'rtl' },
  credit: { fontSize: 11, fontFamily: 'Inter_400Regular', textAlign: 'center' },
  tip: { fontSize: 13, fontFamily: 'Inter_400Regular', lineHeight: 20, padding: 12, borderRadius: 12, textAlign: 'right' },
});
