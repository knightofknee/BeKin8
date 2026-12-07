// components/ExpandButton.tsx
// The one "more of this" control, so every section opens the same way (Brian, 2026-12-06):
//   "Show all N" / "Show less"  when everything is already here and it only unfolds
//   "See more"                  when more has to be loaded
// Centered link text, full-width 44pt tap area.
import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '../providers/ThemeProvider';
import { tap } from '../utils/haptics';

type Props = {
  label: string;
  onPress: () => void;
  color?: string;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
};

export default function ExpandButton({ label, onPress, color, loading, style }: Props) {
  const { colors } = useTheme();
  const c = color ?? colors.linkText;
  return (
    <Pressable
      onPress={() => { tap(); onPress(); }}
      disabled={loading}
      style={({ pressed }) => [st.btn, style, pressed && { opacity: 0.6 }]}
      accessibilityRole="button"
    >
      {loading ? <ActivityIndicator color={c} /> : <Text style={[st.txt, { color: c }]}>{label}</Text>}
    </Pressable>
  );
}

const st = StyleSheet.create({
  btn: { minHeight: 44, alignItems: 'center', justifyContent: 'center', alignSelf: 'stretch' },
  txt: { fontSize: 15, fontWeight: '700' },
});
