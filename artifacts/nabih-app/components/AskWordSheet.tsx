import React, { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, useColorScheme, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import colors from '@/constants/colors';
import { askAboutWord } from '@/lib/ai/geminiClient';

const READY = ['أعطني أمثلة أكثر', 'متى أستعملها؟', 'ما تصريفاتها؟', 'ما الكلمات المشابهة وما الفرق؟'];

export function AskWordSheet({ word, meaning }: { word: string; meaning: string }) {
  const theme = useColorScheme() === 'dark' ? colors.dark : colors.light;
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const [chat, setChat] = useState<{ q: string; a: string }[]>([]);
  const [text, setText] = useState('');
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');

  const ask = async (question: string) => {
    const q = question.trim();
    if (!q || pending) return;
    setPending(q);
    setError('');
    setText('');
    try {
      const a = await askAboutWord(word, meaning, chat, q);
      setChat((c) => [...c, { q, a }]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'تعذر الاتصال');
      setText(q);
    } finally {
      setPending('');
    }
  };

  return (
    <>
      <Pressable onPress={() => setOpen(true)} style={[styles.open, { borderColor: theme.primary }]}>
        <Feather name="message-circle" size={18} color={theme.primary} />
        <Text style={{ color: theme.primary, fontSize: 15 }}>اكتب سؤالك</Text>
      </Pressable>

      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <KeyboardAvoidingView behavior="padding" style={styles.backdrop}>
          <View style={[styles.sheet, { backgroundColor: theme.surface, paddingBottom: insets.bottom + 12 }]}>
            <View style={styles.header}>
              <Text style={[styles.title, { color: theme.text }]}>{word}</Text>
              <Pressable onPress={() => setOpen(false)} hitSlop={12} accessibilityLabel="إغلاق">
                <Feather name="x" size={22} color={theme.text} />
              </Pressable>
            </View>

            <ScrollView style={styles.list} contentContainerStyle={{ gap: 8 }} keyboardShouldPersistTaps="handled">
              {chat.map((m, i) => (
                <View key={i} style={{ gap: 6 }}>
                  <Text style={[styles.text, { color: theme.primary }]}>{m.q}</Text>
                  <Text selectable style={[styles.text, { color: theme.text }]}>{m.a}</Text>
                </View>
              ))}
              {!!pending && <><Text style={[styles.text, { color: theme.primary }]}>{pending}</Text><ActivityIndicator color={theme.primary} /></>}
              {!!error && <Text style={[styles.text, { color: theme.warning }]}>{error}</Text>}
            </ScrollView>

            <View style={styles.chips}>
              {READY.map((q) => (
                <Pressable key={q} disabled={!!pending} onPress={() => ask(q)} style={[styles.chip, { borderColor: theme.border }]}>
                  <Text style={{ color: theme.text }}>{q}</Text>
                </Pressable>
              ))}
            </View>

            <View style={styles.inputRow}>
              <TextInput value={text} onChangeText={setText} placeholder="مثال: ما الفرق بينها وبين...؟" placeholderTextColor={theme.textSecondary}
                style={[styles.input, { color: theme.text, borderColor: theme.border }]} onSubmitEditing={() => ask(text)} />
              <Pressable onPress={() => ask(text)} disabled={!!pending} style={[styles.send, { backgroundColor: theme.primary }]} accessibilityLabel="إرسال">
                <Feather name="send" size={18} color="#FFFFFF" />
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  open: { flexDirection: 'row', gap: 8, borderWidth: 1, borderRadius: 14, padding: 14, alignItems: 'center', justifyContent: 'center', marginTop: 12 },
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: { maxHeight: '85%', borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 16, gap: 12 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { fontSize: 20, fontFamily: 'Inter_700Bold' },
  list: { flexGrow: 0, flexShrink: 1 },
  text: { fontSize: 15, lineHeight: 24, textAlign: 'right', writingDirection: 'rtl' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderWidth: 1, borderRadius: 18, paddingHorizontal: 12, paddingVertical: 8 },
  inputRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  input: { flex: 1, borderWidth: 1, borderRadius: 12, padding: 12, textAlign: 'right' },
  send: { borderRadius: 12, padding: 13 },
});
