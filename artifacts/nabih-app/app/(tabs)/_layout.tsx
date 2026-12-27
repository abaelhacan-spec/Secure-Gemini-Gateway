import React from 'react';
import { Platform, StyleSheet, useColorScheme, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { isLiquidGlassAvailable } from 'expo-glass-effect';
import { Tabs } from 'expo-router';
import { Icon, Label, NativeTabs } from 'expo-router/unstable-native-tabs';
import { SymbolView } from 'expo-symbols';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import colors from '@/constants/colors';

function NativeTabLayout() {
  return (
    <NativeTabs>
      <NativeTabs.Trigger name="home">
        <Icon sf={{ default: 'house', selected: 'house.fill' }} />
        <Label>الرئيسية</Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="dictionary">
        <Icon sf={{ default: 'star', selected: 'star.fill' }} />
        <Label>المفضلة</Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="translator">
        <Icon sf={{ default: 'character.bubble', selected: 'character.bubble.fill' }} />
        <Label>المترجم</Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="journal">
        <Icon sf={{ default: 'journal', selected: 'journal.fill' }} />
        <Label>يومياتي</Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="conversation">
        <Icon sf={{ default: 'bubble.left.and.bubble.right', selected: 'bubble.left.and.bubble.right.fill' }} />
        <Label>نبيه</Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}

function ClassicTabLayout() {
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const theme = isDark ? colors.dark : colors.light;
  const isIOS = Platform.OS === 'ios';
  const insets = useSafeAreaInsets();
  const isWeb = Platform.OS === 'web';

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: theme.primary,
        tabBarInactiveTintColor: theme.muted,
        tabBarStyle: {
          // iOS keeps the floating blur bar; Android uses a normal bar so screens
          // (e.g. the chat input) are laid out above it instead of under it.
          position: isIOS ? 'absolute' : 'relative',
          backgroundColor: isIOS ? 'transparent' : theme.surface,
          borderTopWidth: 1,
          borderTopColor: theme.border,
          elevation: 0,
          // Include the bottom safe area (gesture / navigation bar) so icons aren't squeezed.
          height: isWeb ? 84 : 60 + insets.bottom,
        },
        tabBarLabelStyle: {
          fontSize: 11,
          fontFamily: 'Inter_500Medium',
          marginBottom: isWeb ? 0 : 4,
        },
        tabBarBackground: () =>
          isIOS ? (
            <BlurView
              intensity={80}
              tint={isDark ? 'dark' : 'light'}
              style={StyleSheet.absoluteFill}
            />
          ) : (
            <View style={[StyleSheet.absoluteFill, { backgroundColor: theme.surface }]} />
          ),
      }}
    >
      <Tabs.Screen
        name="home"
        options={{
          title: 'الرئيسية',
          tabBarIcon: ({ color, size }) =>
            isIOS ? (
              <SymbolView name="house.fill" tintColor={color} size={size} />
            ) : (
              <Feather name="home" size={size} color={color} />
            ),
        }}
      />
      <Tabs.Screen
        name="dictionary"
        options={{
          title: 'المفضلة',
          tabBarIcon: ({ color, size }) =>
            isIOS ? (
              <SymbolView name="star.fill" tintColor={color} size={size} />
            ) : (
              <Feather name="star" size={size} color={color} />
            ),
        }}
      />
      <Tabs.Screen
        name="translator"
        options={{
          title: 'المترجم',
          tabBarIcon: ({ color, size }) =>
            isIOS ? (
              <SymbolView name="character.bubble.fill" tintColor={color} size={size} />
            ) : (
              <Feather name="globe" size={size} color={color} />
            ),
        }}
      />
      <Tabs.Screen
        name="journal"
        options={{
          title: 'يومياتي',
          tabBarIcon: ({ color, size }) =>
            isIOS ? (
              <SymbolView name="note.text" tintColor={color} size={size} />
            ) : (
              <Feather name="edit-3" size={size} color={color} />
            ),
        }}
      />
      <Tabs.Screen
        name="conversation"
        options={{
          title: 'نبيه',
          tabBarIcon: ({ color, size }) =>
            isIOS ? (
              <SymbolView name="bubble.left.and.bubble.right.fill" tintColor={color} size={size} />
            ) : (
              <Feather name="message-circle" size={size} color={color} />
            ),
        }}
      />
    </Tabs>
  );
}

export default function TabLayout() {
  if (isLiquidGlassAvailable()) return <NativeTabLayout />;
  return <ClassicTabLayout />;
}
