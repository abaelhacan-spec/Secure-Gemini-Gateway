import * as SecureStore from 'expo-secure-store';

// الرمز يُحفظ على الهاتف فقط، ولا يدخل الكود ولا المستودع
const KEY = 'cloudflare_api_token';

export const getCloudflareToken = () => SecureStore.getItemAsync(KEY);
export const setCloudflareToken = (value: string) =>
  value.trim() ? SecureStore.setItemAsync(KEY, value.trim()) : SecureStore.deleteItemAsync(KEY);
