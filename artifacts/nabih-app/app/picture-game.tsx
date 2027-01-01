import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, useColorScheme } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import colors from '@/constants/colors';
import { generateImage } from '@/lib/ai/cloudflareImage';
import { pickPictureWord } from '@/lib/ai/geminiClient';
import { loadLearnedWords } from '@/src/db/wordOrder';

// المستوى 1: صورة لشيء واحد، والمتعلم يكتب اسمه
export default function PictureGameScreen() {
  const insets = useSafeAreaInsets();
  const theme = useColorScheme() === 'dark' ? colors.dark : colors.light;
  const recent = useRef<string[]>([]);
  const [item, setItem] = useState<{ word: string; uri: string } | null>(null);
  const [answer, setAnswer] = useState('');
  const [result, setResult] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);

  const next = useCallback(async () => {
    setBusy(true);
    setItem(null);
    setAnswer('');
    setResult(null);
    setError('');
    try {
      const learned = [...(await loadLearnedWords())];
      if (!learned.length) throw new Error('أكمل درساً واحداً على الأقل لتظهر لك صور من كلماتك.');
      const fresh = learned.filter((w) => !recent.current.includes(w));
      const sample = (fresh.length ? fresh : learned).sort(() => Math.random() - 0.5).slice(0, 40);
      const { word, prompt } = await pickPictureWord(sample);
      const uri = await generateImage(prompt);
      recent.current = [...recent.current, word].slice(-10);
      setItem({ word, uri });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => { next(); }, [next]);

  const check = () => item && answer.trim() && setResult(answer.trim().toLowerCase() === item.word);

  return (
    <ScrollView style={{ backgroundColor: theme.background }} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.page, { paddingTop: insets.top + 16 }]}>
      <Pressable onPress={() => router.back()} hitSlop={12}>
        <Text style={{ color: theme.primary }}>إغلاق</Text>
      </Pressable>
      {busy && <><ActivityIndicator color={theme.primary} /><Text style={[styles.center, { color: theme.text }]}>أرسم لك صورة...</Text></>}
      {!!error && <Text selectable style={[styles.center, { color: theme.text }]}>{error}</Text>}
      {item && (
        <>
          <Image source={{ uri: item.uri }} style={styles.image} />
          <Text style={[styles.center, { color: theme.text }]}>ما اسم هذا بالإنجليزية؟</Text>
          <TextInput value={answer} onChangeText={setAnswer} editable={result === null} autoCapitalize="none" autoCorrect={false}
            onSubmitEditing={check} style={[styles.input, { color: theme.text, borderColor: theme.cardBorder }]} />
          {result !== null && (
            <Text style={[styles.center, { color: result ? theme.primary : theme.warning }]}>
              {result ? 'صحيح ✓' : `الجواب: ${item.word}`}
            </Text>
          )}
        </>
      )}
      {!busy && (
        <Pressable onPress={item && result === null ? check : next} style={[styles.button, { backgroundColor: theme.primary }]}>
          <Text style={styles.buttonText}>{item && result === null ? 'تحقق' : error ? 'حاول مجدداً' : 'التالي'}</Text>
        </Pressable>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 20, gap: 16 },
  center: { textAlign: 'center', fontSize: 16 },
  image: { width: '100%', aspectRatio: 1, borderRadius: 12 },
  input: { borderWidth: 1, borderRadius: 12, padding: 12, fontSize: 18, textAlign: 'center' },
  button: { borderRadius: 14, padding: 16, alignItems: 'center' },
  buttonText: { color: '#FFFFFF', fontSize: 16 },
});
