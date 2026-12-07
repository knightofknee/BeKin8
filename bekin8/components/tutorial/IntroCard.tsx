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
    // The second line says what the cap is (Brian, 2026-12-04: page one named a cap and never
    // explained it). Same rule and wording as the bonus posts card on New Post.
    body: [
      "It's Twitter with a cap and limited to only your friends by default. You can go public in the settings.",
      "The cap: 1 post every other day. Every 2 days you go without posting banks a bonus post, up to 3.",
    ],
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
  const [textH, setTextH] = useState(0);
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
      <View pointerEvents="box-none" style={[st.wrap, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <View style={[st.card, { backgroundColor: colors.tourSurface, borderColor: colors.tourBorder }]} accessibilityViewIsModal>
          {many ? (
            <View style={st.top}>
              <Text style={[st.count, { color: colors.primary }]}>{`${i + 1}/${pages.length}`}</Text>
              <Pressable onPress={() => { tap(); onClose(false); }} hitSlop={10} accessibilityRole="button">
                <Text style={[st.exit, { color: colors.subtle }]}>{firstRun && i === 0 ? "Skip" : "Exit tour"}</Text>
              </Pressable>
            </View>
          ) : null}
          {/* Every page is laid out; only the current one shows. The block is as tall as the
              tallest page, so the card and its Next button sit in the same spot on every page. */}
          <View style={{ minHeight: textH }}>
            {pages.map((pg, n) => (
              <View
                key={pg.title}
                style={n === i ? null : st.ghost}
                pointerEvents={n === i ? "auto" : "none"}
                accessibilityElementsHidden={n !== i}
                importantForAccessibility={n === i ? "auto" : "no-hide-descendants"}
                onLayout={(e) => {
                  const h = Math.ceil(e.nativeEvent.layout.height);
                  setTextH((cur) => (h > cur ? h : cur));
                }}
              >
                <Text accessibilityRole="header" style={[st.title, { color: colors.text }]}>{pg.title}</Text>
                {pg.body.map((p) => (
                  <Text key={p} style={[st.body, { color: colors.text }]}>{p}</Text>
                ))}
              </View>
            ))}
          </View>
          {/* Back sits left of Next on every page of a many-page card (greyed on page one, so
              Next never changes size or place). Same rule as the welcome tour. */}
          <View style={st.btnRow}>
            {many ? (
              <Pressable
                onPress={() => { tap(); setI((n) => Math.max(0, n - 1)); }}
                disabled={i === 0}
                style={({ pressed }) => [st.back, { borderColor: colors.tourBorder }, i === 0 && { opacity: 0.35 }, pressed && { opacity: 0.7 }]}
                accessibilityRole="button"
                accessibilityState={{ disabled: i === 0 }}
              >
                <Text style={[st.backTxt, { color: colors.text }]}>Back</Text>
              </Pressable>
            ) : null}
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
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  // Light on purpose: the screen behind is the picture, and it has to stay readable.
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(0,0,0,0.28)" },
  // Centered like any dialog. It used to hug the bottom, where it sat on the last posts and the
  // post button and looked like it had slid off the page.
  wrap: { flex: 1, justifyContent: "center", paddingHorizontal: 18 },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 22,
    paddingTop: 22,
    paddingBottom: 22,
    shadowColor: "#000",
    shadowOpacity: 0.45,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: 10 },
    elevation: 16,
  },
  ghost: { position: "absolute", left: 0, right: 0, top: 0, opacity: 0 },
  top: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 20 },
  count: { fontSize: 12, fontWeight: "800", letterSpacing: 0.8 },
  exit: { fontSize: 14, fontWeight: "700" },
  title: { fontSize: 19, lineHeight: 25, fontWeight: "800", marginBottom: 16 },
  body: { fontSize: 15, lineHeight: 23, marginBottom: 12 },
  btnRow: { flexDirection: "row", gap: 10, marginTop: 16 },
  back: { width: 92, height: 48, borderRadius: 12, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  backTxt: { fontSize: 16, fontWeight: "700" },
  btn: { flex: 1, height: 48, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  btnTxt: { color: "#fff", fontSize: 16, fontWeight: "700" },
});
