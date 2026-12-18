import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, useColorScheme, type StyleProp, type ViewStyle } from 'react-native';
import { Feather } from '@expo/vector-icons';
import colors from '@/constants/colors';
import {
  speak, stopSpeaking, getActiveSpeechId, subscribeActiveSpeech, getEnglishSpeechText,
} from '@/src/speech/speech';

interface SpeakButtonProps {
  /** Text to read. Renders nothing if there is no English text to read. */
  text: string | null | undefined;
  /** Unique id per utterance, used to show which button is playing. */
  id: string;
  size?: number;
  style?: StyleProp<ViewStyle>;
}

export function SpeakButton({ text, id, size = 16, style }: SpeakButtonProps) {
  const colorScheme = useColorScheme();
  const theme = colorScheme === 'dark' ? colors.dark : colors.light;
  const [activeId, setActiveId] = useState<string | null>(getActiveSpeechId());

  useEffect(() => subscribeActiveSpeech(setActiveId), []);

  // Stop this utterance if its button leaves the screen while it is playing.
  useEffect(() => {
    return () => {
      if (getActiveSpeechId() === id) stopSpeaking();
    };
  }, [id]);

  const speakable = text ? getEnglishSpeechText(text) : null;
  if (!speakable) return null;

  const isActive = activeId === id;

  return (
    <Pressable
      onPress={() => speak(speakable, id)}
      hitSlop={10}
      accessibilityRole="button"
      accessibilityLabel={isActive ? 'إيقاف النطق' : 'استماع'}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: isActive ? theme.primary : theme.primarySoft, opacity: pressed ? 0.7 : 1 },
        style,
      ]}
    >
      <Feather
        name={isActive ? 'square' : 'volume-2'}
        size={size}
        color={isActive ? '#FFFFFF' : theme.primary}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    width: 32, height: 32, borderRadius: 16,
    alignItems: 'center', justifyContent: 'center',
  },
});
