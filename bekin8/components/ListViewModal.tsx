// components/ListViewModal.tsx
// A whole profile list in a card over whatever is behind it: the list row on New Post (the check
// that the right list is about to be posted, app/create-post.tsx) and a list link opened from the
// web (app/profile/[username].tsx ?list=). The rows are the same as in a post (PostList's
// ListRows). The backdrop is dark and the card has its own border and shadow, so the list never
// reads as part of the page behind it.
import React from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useTheme } from "../providers/ThemeProvider";
import { tap } from "../utils/haptics";
import { ListRows } from "./PostList";

export type ViewableList = {
  title: string;
  items: { text: string; link?: string }[];
  style?: "bullets" | "numbers";
};

export default function ListViewModal({ list, onClose }: { list: ViewableList | null; onClose: () => void }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const items = (list?.items ?? []).filter((i) => i && typeof i.text === "string" && i.text.trim());
  return (
    <Modal visible={!!list} animationType="fade" transparent onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={st.backdrop} onPress={() => { tap(); onClose(); }} accessibilityLabel="Close">
        <Pressable
          style={[st.card, { backgroundColor: colors.card, borderColor: colors.border, maxHeight: height - insets.top - insets.bottom - 64 }]}
          onPress={(e) => e.stopPropagation()}
        >
          <View style={[st.header, { borderBottomColor: colors.border }]}>
            <Text style={[st.title, { color: colors.text }]}>{list?.title}</Text>
            <Pressable onPress={() => { tap(); onClose(); }} hitSlop={12} style={st.close} accessibilityRole="button" accessibilityLabel="Close">
              <MaterialCommunityIcons name="close" size={22} color={colors.subtle} />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={st.body}>
            <View style={[st.box, { backgroundColor: colors.inputBg, borderColor: colors.border }]}>
              <ListRows items={items} numbered={list?.style === "numbers"} />
            </View>
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const st = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.72)", justifyContent: "center", paddingHorizontal: 16 },
  card: {
    borderRadius: 18,
    borderWidth: 1,
    overflow: "hidden",
    shadowColor: "#000",
    shadowOpacity: 0.45,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 10 },
    elevation: 14,
  },
  header: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 18, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  title: { flex: 1, fontSize: 19, lineHeight: 25, fontWeight: "800" },
  close: { minWidth: 32, minHeight: 32, alignItems: "flex-end", justifyContent: "center" },
  body: { padding: 14 },
  box: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 4 },
});
