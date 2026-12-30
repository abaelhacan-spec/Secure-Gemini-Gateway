import React, { useCallback, useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, TextInput, Pressable, useColorScheme,
  KeyboardAvoidingView, Platform, Linking, Alert, ScrollView, ActivityIndicator,
} from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import colors from '@/constants/colors';
import { CloudflareKeyField } from '@/components/CloudflareKeyField';
import { useApp } from '@/src/context/AppContext';
import type { BackupSummary } from '@/src/cloud/backup';
import { getGeminiApiKey, setGeminiApiKey, clearGeminiApiKey } from '@/lib/ai/apiKey';
import {
  speak, getSpeechPrefs, loadSpeechPrefs, setSpeechPrefs, subscribeSpeechPrefs, getAccentStatus,
  type AccentStatus, type SpeechPrefs,
} from '@/src/speech/speech';

const ACCENTS = [
  { id: 'en-US' as const, label: 'أمريكية' },
  { id: 'en-GB' as const, label: 'بريطانية' },
];

const SPEEDS = [
  { id: 'slow' as const, label: 'بطيئة' },
  { id: 'normal' as const, label: 'طبيعية' },
  { id: 'fast' as const, label: 'سريعة' },
];

// The cloud module is loaded on demand (first tap) so Firebase and the Google
// sign-in native module are never touched at app startup.
const loadCloud = () => import('@/src/cloud/backup');

function cloudErrorMessage(e: any): string {
  const code: string = String(e?.code ?? '');
  const msg: string = String(e?.message ?? '');
  if (msg === 'not-configured') {
    return 'إعدادات Firebase غير مكتملة في هذه النسخة من التطبيق. تأكد من متغيرات EXPO_PUBLIC_FIREBASE_* و EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID.';
  }
  if (code.includes('permission-denied')) {
    return 'تم رفض الوصول من Firestore. راجع قواعد الأمان (Rules) في مشروع Firebase.';
  }
  if (code.includes('network') || code.includes('unavailable') || msg.toLowerCase().includes('network')) {
    return 'تعذّر الاتصال بالإنترنت. تحقق من الاتصال وحاول مرة أخرى.';
  }
  if (code === 'PLAY_SERVICES_NOT_AVAILABLE') {
    return 'خدمات Google Play غير متوفرة أو تحتاج إلى تحديث على هذا الجهاز.';
  }
  if (code === 'DEVELOPER_ERROR' || msg.includes('DEVELOPER_ERROR') || code === '10') {
    return 'خطأ في إعداد تسجيل الدخول بحساب Google (بصمة SHA-1 أو Web Client ID). راجع إعدادات Firebase.';
  }
  return 'حدث خطأ غير متوقع. حاول مرة أخرى.';
}

function summaryText(s: BackupSummary): string {
  return [
    `أيام الاستخدام: ${s.usageDays}`,
    `الدروس المكتملة: ${s.completedLessons}`,
    `الكلمات (الشرح المحفوظ): ${s.words}`,
    `أيام التتابع: ${s.streakDays}`,
  ].join('\n');
}

export default function SettingsScreen() {
  const insets = useSafeAreaInsets();
  const { refreshProfile } = useApp();
  const colorScheme = useColorScheme();
  const theme = colorScheme === 'dark' ? colors.dark : colors.light;

  const [apiKey, setApiKeyState] = useState('');
  const [savedKeyExists, setSavedKeyExists] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [speechPrefs, setSpeechPrefsState] = useState<SpeechPrefs>(getSpeechPrefs());
  const [accentStatus, setAccentStatus] = useState<AccentStatus>('unknown');
  const [cloudBusy, setCloudBusy] = useState<'backup' | 'restore' | null>(null);

  useEffect(() => {
    loadSpeechPrefs().then(setSpeechPrefsState);
    return subscribeSpeechPrefs(setSpeechPrefsState);
  }, []);

  useEffect(() => {
    let cancelled = false;
    getAccentStatus(speechPrefs.accent).then((s) => {
      if (!cancelled) setAccentStatus(s);
    });
    return () => {
      cancelled = true;
    };
  }, [speechPrefs.accent]);

  useEffect(() => {
    (async () => {
      const existing = await getGeminiApiKey();
      if (existing) {
        setApiKeyState(existing);
        setSavedKeyExists(true);
      }
    })();
  }, []);

  const handleSave = useCallback(async () => {
    if (!apiKey.trim()) {
      Alert.alert('مطلوب', 'الرجاء إدخال مفتاح API صالح.');
      return;
    }
    setSaving(true);
    await setGeminiApiKey(apiKey.trim());
    setSaving(false);
    setSavedKeyExists(true);
    Alert.alert('تم الحفظ', 'تم حفظ مفتاح Gemini API بنجاح.');
  }, [apiKey]);

  const handleClear = useCallback(() => {
    Alert.alert('حذف المفتاح', 'هل أنت متأكد من حذف مفتاح API؟', [
      { text: 'إلغاء', style: 'cancel' },
      {
        text: 'حذف',
        style: 'destructive',
        onPress: async () => {
          await clearGeminiApiKey();
          setApiKeyState('');
          setSavedKeyExists(false);
        },
      },
    ]);
  }, []);

  const handleBackup = useCallback(async () => {
    if (cloudBusy) return;
    setCloudBusy('backup');
    try {
      const { backupToCloud } = await loadCloud();
      const summary = await backupToCloud();
      Alert.alert('تم النسخ الاحتياطي', summaryText(summary));
    } catch (e: any) {
      if (e?.message !== 'cancelled') Alert.alert('تعذّر النسخ الاحتياطي', cloudErrorMessage(e));
    } finally {
      setCloudBusy(null);
    }
  }, [cloudBusy]);

  const runRestore = useCallback(async () => {
    setCloudBusy('restore');
    try {
      const { restoreFromCloud } = await loadCloud();
      const summary = await restoreFromCloud();
      if (!summary) {
        Alert.alert('لا توجد نسخة احتياطية', 'لم يتم العثور على نسخة احتياطية لهذا الحساب بعد.');
        return;
      }
      await refreshProfile();
      Alert.alert('تمت الاستعادة', summaryText(summary));
    } catch (e: any) {
      if (e?.message !== 'cancelled') Alert.alert('تعذّرت الاستعادة', cloudErrorMessage(e));
    } finally {
      setCloudBusy(null);
    }
  }, [refreshProfile]);

  const handleRestore = useCallback(() => {
    if (cloudBusy) return;
    Alert.alert(
      'استعادة النسخة الاحتياطية',
      'سيتم دمج بياناتك المحفوظة في السحابة مع بيانات هذا الجهاز دون حذف أي شيء موجود عليه.',
      [
        { text: 'إلغاء', style: 'cancel' },
        { text: 'استعادة', onPress: runRestore },
      ]
    );
  }, [cloudBusy, runRestore]);

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: theme.background }]}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      {/* Header */}
      <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
        <Pressable onPress={() => router.back()} style={styles.closeBtn}>
          <Feather name="x" size={24} color={theme.text} />
        </Pressable>
        <Text style={[styles.headerTitle, { color: theme.text }]}>الإعدادات</Text>
        <View style={{ width: 40 }} />
      </View>

      <ScrollView
        style={styles.flex}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <Text style={[styles.sectionTitle, { color: theme.text }]}>مفتاح Gemini API</Text>
        <Text style={[styles.sectionDesc, { color: theme.textSecondary }]}>
          يستخدم نبيه مفتاحك الخاص للتواصل مباشرة مع Gemini من هاتفك. لا يمر أي طلب عبر أي خادم وسيط، والمفتاح يُحفظ بشكل مشفّر على جهازك فقط.
        </Text>

        <View style={[styles.inputRow, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <TextInput
            value={apiKey}
            onChangeText={setApiKeyState}
            placeholder="ألصق مفتاح API هنا"
            placeholderTextColor={theme.muted}
            secureTextEntry={!showKey}
            autoCapitalize="none"
            autoCorrect={false}
            style={[styles.input, { color: theme.text }]}
          />
          <Pressable onPress={() => setShowKey((s) => !s)} style={styles.eyeBtn}>
            <Feather name={showKey ? 'eye-off' : 'eye'} size={20} color={theme.muted} />
          </Pressable>
        </View>

        <Pressable
          style={[styles.saveBtn, { backgroundColor: theme.primary, opacity: saving ? 0.7 : 1 }]}
          onPress={handleSave}
          disabled={saving}
        >
          <Text style={styles.saveBtnText}>{saving ? 'جارٍ الحفظ...' : 'حفظ المفتاح'}</Text>
        </Pressable>

        {savedKeyExists && (
          <Pressable style={styles.clearBtn} onPress={handleClear}>
            <Text style={[styles.clearBtnText, { color: theme.danger }]}>حذف المفتاح المحفوظ</Text>
          </Pressable>
        )}

        <Pressable
          style={styles.linkBtn}
          onPress={() => Linking.openURL('https://aistudio.google.com/app/apikey')}
        >
          <Feather name="external-link" size={16} color={theme.primary} />
          <Text style={[styles.linkText, { color: theme.primary }]}>
            احصل على مفتاح مجاني من Google AI Studio
          </Text>
        </Pressable>

        <Text style={[styles.sectionTitle, styles.sectionSpaced, { color: theme.text }]}>النطق الصوتي</Text>
        <Text style={[styles.sectionDesc, { color: theme.textSecondary }]}>
          ينطق نبيه بمحرك النطق في هاتفك، ولا يُرسل أي نص لتوليد الصوت. يعمل دون إنترنت إذا كانت حزمة الصوت محمّلة.
        </Text>

        <Text style={[styles.label, { color: theme.text }]}>اللهجة</Text>
        <View style={styles.chipRow}>
          {ACCENTS.map((a) => {
            const selected = speechPrefs.accent === a.id;
            return (
              <Pressable
                key={a.id}
                onPress={() => setSpeechPrefs({ accent: a.id })}
                style={[styles.chip, { backgroundColor: selected ? theme.primary : theme.surface, borderColor: selected ? theme.primary : theme.border }]}
              >
                <Text style={[styles.chipText, { color: selected ? '#FFFFFF' : theme.textSecondary }]}>{a.label}</Text>
              </Pressable>
            );
          })}
        </View>

        <Text style={[styles.label, { color: theme.text }]}>سرعة النطق</Text>
        <View style={styles.chipRow}>
          {SPEEDS.map((s) => {
            const selected = speechPrefs.speed === s.id;
            return (
              <Pressable
                key={s.id}
                onPress={() => setSpeechPrefs({ speed: s.id })}
                style={[styles.chip, { backgroundColor: selected ? theme.primary : theme.surface, borderColor: selected ? theme.primary : theme.border }]}
              >
                <Text style={[styles.chipText, { color: selected ? '#FFFFFF' : theme.textSecondary }]}>{s.label}</Text>
              </Pressable>
            );
          })}
        </View>

        {accentStatus === 'fallback' && (
          <Text style={[styles.noteText, { color: theme.warning }]}>
            لا يتوفر صوت هذه اللهجة على جهازك، وسيُستخدم صوت إنجليزي بديل.
          </Text>
        )}
        {accentStatus === 'unavailable' && (
          <Text style={[styles.noteText, { color: theme.warning }]}>
            لا يتوفر أي صوت إنجليزي على جهازك. ثبّت حزمة الصوت من إعدادات الهاتف ضمن "تحويل النص إلى كلام".
          </Text>
        )}

        <Pressable
          style={[styles.testBtn, { borderColor: theme.primary }]}
          onPress={() => speak('Hello, I am Nabih, your English teacher.', 'settings-test')}
        >
          <Feather name="volume-2" size={16} color={theme.primary} />
          <Text style={[styles.testBtnText, { color: theme.primary }]}>جرّب الصوت</Text>
        </Pressable>

        <Text style={[styles.sectionTitle, styles.sectionSpaced, { color: theme.text }]}>النسخ الاحتياطي السحابي</Text>
        <Text style={[styles.sectionDesc, { color: theme.textSecondary }]}>
          احفظ تقدّمك (أيام الاستخدام والدروس المكتملة والتتابع وشرح الكلمات) في حسابك على Google، واستعده لاحقًا على هذا الجهاز أو جهاز جديد. لا يتم أي شيء تلقائيًا؛ كل عملية تبدأ بضغطتك فقط، ولا يُحفظ مفتاح Gemini في السحابة.
        </Text>

        <Pressable
          style={[styles.saveBtn, styles.cloudBtn, { backgroundColor: theme.primary, opacity: cloudBusy ? 0.7 : 1 }]}
          onPress={handleBackup}
          disabled={!!cloudBusy}
        >
          {cloudBusy === 'backup' ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Feather name="upload-cloud" size={18} color="#FFFFFF" />
          )}
          <Text style={styles.saveBtnText}>
            {cloudBusy === 'backup' ? 'جارٍ النسخ...' : 'نسخ احتياطي إلى السحابة'}
          </Text>
        </Pressable>

        <Pressable
          style={[styles.testBtn, styles.cloudBtn, { borderColor: theme.primary, opacity: cloudBusy ? 0.7 : 1 }]}
          onPress={handleRestore}
          disabled={!!cloudBusy}
        >
          {cloudBusy === 'restore' ? (
            <ActivityIndicator color={theme.primary} />
          ) : (
            <Feather name="download-cloud" size={18} color={theme.primary} />
          )}
          <Text style={[styles.testBtnText, { color: theme.primary }]}>
            {cloudBusy === 'restore' ? 'جارٍ الاستعادة...' : 'استعادة من السحابة'}
          </Text>
        </Pressable>
        <CloudflareKeyField />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  closeBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { fontSize: 18, fontFamily: 'Inter_600SemiBold' },
  content: { paddingHorizontal: 20, paddingTop: 12 },
  sectionTitle: { fontSize: 16, fontFamily: 'Inter_600SemiBold', marginBottom: 8, textAlign: 'right' },
  sectionDesc: { fontSize: 13, fontFamily: 'Inter_400Regular', lineHeight: 20, marginBottom: 20, textAlign: 'right' },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    marginBottom: 16,
  },
  input: { flex: 1, paddingVertical: 14, fontSize: 15, fontFamily: 'Inter_400Regular', textAlign: 'left' },
  eyeBtn: { padding: 6 },
  saveBtn: { borderRadius: 12, paddingVertical: 14, alignItems: 'center', marginBottom: 12 },
  saveBtnText: { color: '#FFFFFF', fontSize: 15, fontFamily: 'Inter_600SemiBold' },
  clearBtn: { alignItems: 'center', paddingVertical: 8, marginBottom: 20 },
  clearBtnText: { fontSize: 14, fontFamily: 'Inter_500Medium' },
  linkBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 8 },
  linkText: { fontSize: 13, fontFamily: 'Inter_500Medium' },
  sectionSpaced: { marginTop: 28 },
  label: { fontSize: 15, fontFamily: 'Inter_600SemiBold', textAlign: 'right', marginBottom: 8 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 16 },
  chip: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 20, borderWidth: 1 },
  chipText: { fontSize: 14, fontFamily: 'Inter_500Medium' },
  noteText: { fontSize: 13, fontFamily: 'Inter_400Regular', lineHeight: 20, textAlign: 'right', marginBottom: 12 },
  testBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    borderWidth: 1, borderRadius: 12, paddingVertical: 12, marginTop: 4,
  },
  testBtnText: { fontSize: 15, fontFamily: 'Inter_600SemiBold' },
  cloudBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
});
