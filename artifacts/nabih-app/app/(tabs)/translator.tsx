import { EnText } from '@/components/EnText';
import React, { useState } from 'react';
import {
  View, Text, StyleSheet, Pressable, TextInput, useColorScheme, ScrollView, ActivityIndicator,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import colors from '@/constants/colors';
import { SpeakButton } from '@/components/SpeakButton';
import { useAiTranslateText } from '@/lib/ai/hooks';
import type { TranslateTextResult } from '@/lib/ai/prompts';

export default function TranslatorScreen() {
  const insets = useSafeAreaInsets();
  const colorScheme = useColorScheme();
  const theme = colorScheme === 'dark' ? colors.dark : colors.light;

  const [input, setInput] = useState('');
  const [result, setResult] = useState<(TranslateTextResult & { source: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mutation = useAiTranslateText();

  const handleTranslate = async () => {
    const source = input.trim();
    if (!source || mutation.isPending) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setError(null);
    setResult(null);
    try {
      const res = await mutation.mutateAsync({ data: { text: source } });
      setResult({ ...res, source });
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'تعذّرت الترجمة، حاول مجدداً.');
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: theme.background }]}>
      <View style={[styles.header, { paddingTop: insets.top + 16, backgroundColor: theme.surface, borderBottomColor: theme.border }]}>
        <Text style={[styles.title, { color: theme.text }]}>المترجم</Text>
        <Text style={[styles.sub, { color: theme.textSecondary }]}>عربي ⇄ English</Text>
      </View>

      <ScrollView
        contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 100 }]}
        keyboardShouldPersistTaps="handled"
      >
        <TextInput
          style={[styles.input, { color: theme.text, backgroundColor: theme.surface, borderColor: theme.border }]}
          placeholder="اكتب كلمة أو جملة..."
          placeholderTextColor={theme.muted}
          value={input}
          onChangeText={setInput}
          multiline
          maxLength={500}
          autoCorrect={false}
        />
        <Pressable
          onPress={handleTranslate}
          disabled={!input.trim() || mutation.isPending}
          style={[styles.button, { backgroundColor: theme.primary, opacity: !input.trim() || mutation.isPending ? 0.5 : 1 }]}
        >
          {mutation.isPending ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <>
              <Feather name="globe" size={18} color="#FFFFFF" />
              <Text style={styles.buttonText}>ترجم</Text>
            </>
          )}
        </Pressable>

        {!!error && <Text selectable style={[styles.error, { color: theme.danger }]}>{error}</Text>}

        {result && (
          <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <Text selectable style={[styles.translation, { color: theme.primary }]}>{result.translation}</Text>
            {/* Reads whichever side is English; renders nothing for Arabic. */}
            <SpeakButton text={result.translation} id="translator-out" />
            <SpeakButton text={result.source} id="translator-in" />

            {result.meanings.map((m, i) => (
              <View key={i} style={[styles.meaning, { borderTopColor: theme.border }]}>
                <Text selectable style={[styles.meaningText, { color: theme.text }]}>
                  {m.translation}{m.partOfSpeech ? ` (${m.partOfSpeech})` : ''}
                </Text>
                {!!m.example && (
                  <EnText selectable style={[styles.example, { color: theme.text }]}>"{m.example}"</EnText>
                )}
                {!!m.exampleTranslation && (
                  <Text selectable style={[styles.exampleTrans, { color: theme.textSecondary }]}>{m.exampleTranslation}</Text>
                )}
                <SpeakButton text={m.example} id={`translator-ex-${i}`} />
              </View>
            ))}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { paddingHorizontal: 20, paddingBottom: 16, gap: 6, borderBottomWidth: 1 },
  title: { fontSize: 26, fontFamily: 'Inter_700Bold', textAlign: 'right' },
  sub: { fontSize: 14, fontFamily: 'Inter_400Regular', textAlign: 'right' },
  body: { padding: 16, gap: 14 },
  input: {
    borderWidth: 1, borderRadius: colors.radius, padding: 14, minHeight: 96,
    fontSize: 17, fontFamily: 'Inter_400Regular', textAlignVertical: 'top',
  },
  button: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    paddingVertical: 14, borderRadius: colors.radius,
  },
  buttonText: { color: '#FFFFFF', fontSize: 16, fontFamily: 'Inter_600SemiBold' },
  error: { fontSize: 14, fontFamily: 'Inter_400Regular', textAlign: 'center', lineHeight: 22 },
  card: { borderWidth: 1, borderRadius: 16, padding: 18, gap: 12, alignItems: 'center' },
  translation: { fontSize: 24, fontFamily: 'Inter_700Bold', textAlign: 'center' },
  meaning: { alignSelf: 'stretch', borderTopWidth: 1, paddingTop: 12, gap: 6, alignItems: 'center' },
  meaningText: { fontSize: 16, fontFamily: 'Inter_600SemiBold', textAlign: 'center' },
  example: { fontSize: 15, fontFamily: 'Inter_500Medium', textAlign: 'center', lineHeight: 24 },
  exampleTrans: { fontSize: 14, fontFamily: 'Inter_400Regular', textAlign: 'center', lineHeight: 22 },
});
