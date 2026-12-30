import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, useColorScheme, View } from 'react-native';
import colors from '@/constants/colors';
import { getCloudflareToken, setCloudflareToken } from '@/lib/ai/cloudflareKey';

export function CloudflareKeyField() {
  const theme = useColorScheme() === 'dark' ? colors.dark : colors.light;
  const [value, setValue] = useState('');
  const [status, setStatus] = useState('');

  useEffect(() => {
    getCloudflareToken().then((v) => v && setValue(v)).catch(() => {});
  }, []);

  const save = async () => {
    try {
      await setCloudflareToken(value);
      setStatus(value.trim() ? 'تم الحفظ ✓' : 'تم المسح');
    } catch {
      setStatus('تعذر الحفظ');
    }
  };

  return (
    <View style={styles.box}>
      <Text style={[styles.title, { color: theme.text }]}>رمز Cloudflare (توليد الصور)</Text>
      <TextInput
        value={value}
        onChangeText={(t) => { setValue(t); setStatus(''); }}
        placeholder="الصق الرمز هنا"
        placeholderTextColor={theme.textSecondary}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        style={[styles.input, { color: theme.text, borderColor: theme.border }]}
      />
      <Pressable onPress={save} style={[styles.button, { backgroundColor: theme.primary }]}>
        <Text style={styles.buttonText}>حفظ الرمز</Text>
      </Pressable>
      {!!status && <Text style={{ color: theme.textSecondary, textAlign: 'center' }}>{status}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: 10, marginTop: 28 },
  title: { fontSize: 16, fontFamily: 'Inter_700Bold' },
  input: { borderWidth: 1, borderRadius: 12, padding: 12, textAlign: 'left' },
  button: { borderRadius: 12, padding: 14, alignItems: 'center' },
  buttonText: { color: '#FFFFFF', fontSize: 15 },
});
