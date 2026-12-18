/**
 * Local text-to-speech for Nabih, built on expo-speech.
 *
 * Everything here runs on the device's own speech engine. No text is sent to
 * Gemini or any other server to generate audio, and no audio files are stored.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Speech from 'expo-speech';

export type Accent = 'en-US' | 'en-GB';
export type SpeedKey = 'slow' | 'normal' | 'fast';
export interface SpeechPrefs {
  accent: Accent;
  speed: SpeedKey;
}
export type AccentStatus = 'available' | 'fallback' | 'unavailable' | 'unknown';

export const SPEED_RATE: Record<SpeedKey, number> = { slow: 0.6, normal: 1.0, fast: 1.3 };
const DEFAULT_PREFS: SpeechPrefs = { accent: 'en-US', speed: 'normal' };
const PREFS_KEY = '@nabih/speechPrefs';

type VoiceList = Awaited<ReturnType<typeof Speech.getAvailableVoicesAsync>>;

// ── Preferences ────────────────────────────────────────────────────────────

let prefs: SpeechPrefs = DEFAULT_PREFS;
const prefListeners = new Set<(p: SpeechPrefs) => void>();

export function getSpeechPrefs(): SpeechPrefs {
  return prefs;
}

export function subscribeSpeechPrefs(listener: (p: SpeechPrefs) => void): () => void {
  prefListeners.add(listener);
  return () => {
    prefListeners.delete(listener);
  };
}

export async function loadSpeechPrefs(): Promise<SpeechPrefs> {
  try {
    const raw = await AsyncStorage.getItem(PREFS_KEY);
    if (raw) {
      const saved = JSON.parse(raw) as Partial<SpeechPrefs>;
      prefs = {
        accent: saved.accent === 'en-GB' ? 'en-GB' : 'en-US',
        speed: saved.speed === 'slow' || saved.speed === 'fast' ? saved.speed : 'normal',
      };
      prefListeners.forEach((l) => l(prefs));
    }
  } catch {
    // Storage unavailable: keep defaults.
  }
  return prefs;
}

export async function setSpeechPrefs(next: Partial<SpeechPrefs>): Promise<void> {
  prefs = { ...prefs, ...next };
  prefListeners.forEach((l) => l(prefs));
  try {
    await AsyncStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Non-fatal: the choice still applies for this session.
  }
}

// ── Voices ─────────────────────────────────────────────────────────────────

let cachedVoices: VoiceList | null = null;

async function getVoices(): Promise<VoiceList> {
  if (cachedVoices && cachedVoices.length > 0) return cachedVoices;
  try {
    cachedVoices = await Speech.getAvailableVoicesAsync();
  } catch {
    cachedVoices = [];
  }
  return cachedVoices;
}

const normalizeLang = (lang: string) => lang.replace('_', '-').toLowerCase();

function pickVoice(voices: VoiceList, accent: Accent) {
  const exact = voices.find((v) => normalizeLang(v.language) === accent.toLowerCase());
  if (exact) return { identifier: exact.identifier, exact: true, anyEnglish: true };
  const anyEnglish = voices.find((v) => normalizeLang(v.language).startsWith('en'));
  return { identifier: anyEnglish?.identifier, exact: false, anyEnglish: !!anyEnglish };
}

/** Tells the settings screen whether the chosen accent has its own voice on this phone. */
export async function getAccentStatus(accent: Accent): Promise<AccentStatus> {
  const voices = await getVoices();
  if (voices.length === 0) return 'unknown';
  const pick = pickVoice(voices, accent);
  if (pick.exact) return 'available';
  return pick.anyEnglish ? 'fallback' : 'unavailable';
}

// ── Playback (one utterance at a time) ──────────────────────────────────────

let activeId: string | null = null;
let activeToken = 0;
const activeListeners = new Set<(id: string | null) => void>();

function setActive(id: string | null) {
  activeId = id;
  activeListeners.forEach((l) => l(id));
}

export function getActiveSpeechId(): string | null {
  return activeId;
}

export function subscribeActiveSpeech(listener: (id: string | null) => void): () => void {
  activeListeners.add(listener);
  return () => {
    activeListeners.delete(listener);
  };
}

export function stopSpeaking(): void {
  activeToken += 1;
  setActive(null);
  try {
    Speech.stop();
  } catch {
    // Engine not available: nothing to stop.
  }
}

function finish(token: number) {
  // Ignore callbacks from an utterance that was already replaced or stopped.
  if (token === activeToken) setActive(null);
}

/**
 * Speaks `text` with the user's accent and speed. Starting a new utterance
 * stops the previous one; tapping the same button again stops it.
 */
export async function speak(text: string, id: string): Promise<void> {
  const clean = text.trim();
  if (!clean) return;

  if (activeId === id) {
    stopSpeaking();
    return;
  }

  stopSpeaking();
  const token = activeToken;
  setActive(id);

  try {
    const current = getSpeechPrefs();
    const voices = await getVoices();
    if (token !== activeToken) return; // superseded while loading voices

    const pick = pickVoice(voices, current.accent);
    const done = () => finish(token);
    Speech.speak(clean, {
      language: current.accent,
      voice: pick.identifier,
      rate: SPEED_RATE[current.speed],
      pitch: 1,
      onDone: done,
      onStopped: done,
      onError: done,
    });
  } catch {
    finish(token);
  }
}

// ── Text helpers ───────────────────────────────────────────────────────────

const ARABIC_RUN = /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]+/g;
const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{2B00}-\u{2BFF}\uFE0F\u200D]/gu;

/**
 * Returns the English part of a text that is safe to read with an English
 * voice, or null if there is nothing English to read. Arabic runs and emoji
 * are removed so explanations written in Arabic are not read aloud.
 */
export function getEnglishSpeechText(raw: string): string | null {
  const cleaned = raw
    .replace(ARABIC_RUN, ' ')
    .replace(EMOJI, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const latinLetters = (cleaned.match(/[A-Za-z]/g) ?? []).length;
  return latinLetters >= 2 ? cleaned : null;
}
