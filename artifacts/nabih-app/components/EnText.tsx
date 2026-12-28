import { Text, type TextProps, StyleSheet } from 'react-native';

// نص إنجليزي خالص داخل واجهة RTL: يبقى اتجاهه من اليسار إلى اليمين
// ولا يتغير ترتيب الكلمات أو موضع علامات الاقتباس.
// لا يفرض محاذاة، فتبقى المحاذاة المحددة في كل شاشة (مركز، يمين...) كما هي.
export function EnText({ style, ...rest }: TextProps) {
  return <Text {...rest} style={[styles.en, style]} />;
}

const styles = StyleSheet.create({
  en: { writingDirection: 'ltr' },
});
