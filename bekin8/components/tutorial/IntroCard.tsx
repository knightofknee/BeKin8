// components/tutorial/IntroCard.tsx
// The LIGHT way to explain something (Brian, 2026-12-03): a small card over the real screen, which
// stays visible behind it. Tap anywhere outside the card and it is gone, so someone eager to post
// loses one tap. No pinned text box, no button bar across the bottom of the screen: the card has
// its own "1/2" and its own Next / Done.
//
// Used for the Feed's first visit and the ? on New Post (FEED_PAGES), and for the bonus posts
// button on New Post (one page, no counter).
import React, { useEffect, useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../../providers/ThemeProvider";
import { tap } from "../../utils/haptics";

export type IntroPage = { title: string; body: string[] };

/** Posts and complaints. The words are Brian's (they were the two feed steps of the old tour). */
export const FEED_PAGES: IntroPage[] = [
  {
    title: "Posts go to your friends",
    body: ["It's Twitter with a cap and limited to only your friends by default. You can go public in the settings."],
  },
  {
    title: "Complaints: for friends, or for the record",
    body: [
      "The good ones you share with friends, and the ones about a company. Keep the two separate, or share when it makes sense. Say it here without trauma dumping on someone else.",
    ],
  },
];

type Props = {
  visible: boolean;
  pages: IntroPage[];
  /** `finished` = they reached Done (not an early way out). */
  onClose: (finished: boolean) => void;
  /** The first time it shows by itself, page one's way out reads "Skip". Every other time, and on
   *  every later page, it reads "Exit tour": you are leaving, not skipping. */
  firstRun?: boolean;
};

export default function IntroCard({ visible, pages, onClose, firstRun = false }: Props) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [i, setI] = useState(0);
  useEffect(() => {
    if (visible) setI(0);
  }, [visible]);
  const page = pages[Math.min(i, pages.length - 1)];
  const many = pages.length > 1;
  const last = i >= pages.length - 1;
  if (!page) return null;
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={() => onClose(false)}>
      <Pressable style={st.backdrop} onPress={() => onClose(false)} accessibilityLabel="Close" />
      <View pointerEvents="box-none" style={[st.wrap, { paddingBottom: insets.bottom + 96 }]}>
        <View style={[st.card, { backgroundColor: colors.tourSurface, borderColor: colors.tourBorder }]} accessibilityViewIsModal>
          {many ? (
            <View style={st.top}>
              <Text style={[st.count, { color: colors.primary }]}>{`${i + 1}/${pages.length}`}</Text>
              <Pressable onPress={() => { tap(); onClose(false); }} hitSlop={10} accessibilityRole="button">
                <Text style={[st.exit, { color: colors.subtle }]}>{firstRun && i === 0 ? "Skip" : "Exit tour"}</Text>
              </Pressable>
            </View>
          ) : null}
          <Text accessibilityRole="header" style={[st.title, { color: colors.text }]}>{page.title}</Text>
          {page.body.map((p) => (
            <Text key={p} style={[st.body, { color: colors.text }]}>{p}</Text>
          ))}
          <Pressable
            onPress={() => {
              tap();
              if (last) onClose(true);
              else setI((n) => n + 1);
            }}
            style={({ pressed }) => [st.btn, { backgroundColor: colors.primary }, pressed && { opacity: 0.85 }]}
            accessibilityRole="button"
          >
            <Text style={st.btnTxt}>{last ? "Done" : "Next"}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  // Light on purpose: the screen behind is the picture, and it has to stay readable.
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(0,0,0,0.28)" },
  wrap: { flex: 1, justifyContent: "flex-end", paddingHorizontal: 18 },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    shadowColor: "#000",
    shadowOpacity: 0.45,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: 10 },
    elevation: 16,
  },
  top: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 },
  count: { fontSize: 12, fontWeight: "800", letterSpacing: 0.8 },
  exit: { fontSize: 14, fontWeight: "700" },
  title: { fontSize: 18, lineHeight: 23, fontWeight: "800", marginBottom: 8 },
  body: { fontSize: 15, lineHeight: 22, marginBottom: 8 },
  btn: { marginTop: 6, height: 46, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  btnTxt: { color: "#fff", fontSize: 16, fontWeight: "700" },
});
