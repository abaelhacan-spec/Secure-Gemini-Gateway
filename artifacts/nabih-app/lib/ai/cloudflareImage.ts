import { CLOUDFLARE_ACCOUNT_ID } from '@/constants/secrets';
import { getCloudflareToken } from './cloudflareKey';

const MODEL = '@cf/black-forest-labs/flux-1-schnell';

/** يولّد صورة من وصف إنجليزي ويعيدها بصيغة data URI. */
export async function generateImage(prompt: string): Promise<string> {
  const token = await getCloudflareToken();
  if (!token) throw new Error('أضف رمز Cloudflare في الإعدادات أولاً');
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID}/ai/run/${MODEL}`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, steps: 4, seed: Math.floor(Math.random() * 1_000_000) }),
    }
  );
  const data = await res.json().catch(() => null);
  const image = data?.result?.image;
  if (!res.ok || !image) {
    throw new Error(data?.errors?.[0]?.message ?? `HTTP ${res.status}`);
  }
  return `data:image/jpeg;base64,${image}`;
}
