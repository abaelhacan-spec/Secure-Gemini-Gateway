import React, { useState } from 'react';
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, useColorScheme } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import colors from '@/constants/colors';
import { generateImage } from '@/lib/ai/cloudflareImage';

// شاشة اختبار (الخطوة 1): التأكد من المفتاح وجودة الصور
export default function PictureGameScreen() {
  const insets = useSafeAreaInsets();
  const theme = useColorScheme() === 'dark' ? colors.dark : colors.light;
  const [prompt, setPrompt] = useState('A single red apple on a white background, simple flat illustration, no text');
  const [uri, setUri] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setUri(await generateImage(prompt));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView style={{ backgroundColor: theme.background }} contentContainerStyle={[styles.page, { paddingTop: insets.top + 16 }]}>
      <Pressable onPress={() => router.back()} hitSlop={12}>
        <Text style={{ color: theme.primary }}>إغلاق</Text>
      </Pressable>
      <TextInput value={prompt} onChangeText={setPrompt} multiline style={[styles.input, { color: theme.text, borderColor: theme.cardBorder }]} />
      <Pressable onPress={run} disabled={busy} style={[styles.button, { backgroundColor: theme.primary, opacity: busy ? 0.5 : 1 }]}>
        <Text style={styles.buttonText}>ولّد الصورة</Text>
      </Pressable>
      {busy && <ActivityIndicator color={theme.primary} />}
      {error && <Text selectable style={{ color: theme.text }}>تعذر التوليد: {error}</Text>}
      {uri && <Image source={{ uri }} style={styles.image} />}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 20, gap: 16 },
  input: { borderWidth: 1, borderRadius: 12, padding: 12, minHeight: 90, textAlign: 'left', writingDirection: 'ltr' },
  button: { borderRadius: 14, padding: 16, alignItems: 'center' },
  buttonText: { color: '#FFFFFF', fontSize: 16 },
  image: { width: '100%', aspectRatio: 1, borderRadius: 12 },
});
