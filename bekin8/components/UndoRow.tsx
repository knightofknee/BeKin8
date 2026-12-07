// components/UndoRow.tsx
// What a removed thing turns into, in its own place: what happened, and Undo (Brian, 2026-12-06:
// undo instead of confirms; deletes of my own writing confirm AND undo). Same look as the
// dismissed-suggestion rows in components/ListSuggestions. One row per removed thing; the screen
// keeps them until you leave it (lib/pendingUndo).
import React from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { useTheme } from "../providers/ThemeProvider";
import { selection } from "../utils/haptics";

type Props = {
  label: string;
  onUndo: () => void;
  busy?: boolean;
  /** The row's box, so it sits where the removed thing sat (a card, a list row, a chat line). */
  style?: StyleProp<ViewStyle>;
};

export default function UndoRow({ label, onUndo, busy = false, style }: Props) {
  const { colors } = useTheme();
  return (
    <View style={[st.row, style]}>
      <Text style={[st.label, { color: colors.subtle }]} numberOfLines={2}>{label}</Text>
      <Pressable
        onPress={() => { if (busy) return; selection(); onUndo(); }}
        disabled={busy}
        hitSlop={6}
        style={({ pressed }) => [st.btn, { borderColor: colors.primary }, pressed && { opacity: 0.6 }]}
        accessibilityRole="button"
        accessibilityLabel={`Undo: ${label}`}
      >
        {busy ? <ActivityIndicator size="small" color={colors.primary} /> : <Text style={[st.btnTxt, { color: colors.primary }]}>Undo</Text>}
      </Pressable>
    </View>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10, minHeight: 52 },
  label: { flex: 1, fontSize: 15, fontStyle: "italic" },
  btn: { minWidth: 64, height: 36, borderRadius: 18, borderWidth: 1.5, alignItems: "center", justifyContent: "center", paddingHorizontal: 14 },
  btnTxt: { fontSize: 15, fontWeight: "800" },
});
