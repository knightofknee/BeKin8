// components/PostList.tsx
// The list inside a post that shares one (a post whose link is a list link, lib/outsideLinks).
// Readers came for the list, so the post shows it, set for reading: title, the author's words, then
// this (Brian, 2026-12-05; no link line since 2026-12-06). Long lists stop at CAP with "Show all N";
// opened, the same spot reads "Show less", which folds it and brings the reader back to the post's
// top (onCollapse: the screen scrolls its own list), so a long list never strands them halfway down.
//
// It is read from the author's profile by the author's account id (never the username in the link,
// which a rename would break), so fixing a typo in the list fixes the post. While it loads, a
// placeholder of the folded size holds the space so the feed does not jump; a deleted list says so.
//
// ListRows is the row drawing itself, shared with ListViewModal so a list looks the same anywhere.
import React, { useEffect, useState } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { doc, getDoc, onSnapshot } from "firebase/firestore";
import { auth, db } from "../firebase.config";
import { canSeeList, listVisibilityOf } from "../lib/listVisibility";
import { parseListLink } from "../lib/outsideLinks";
import { useTheme } from "../providers/ThemeProvider";
import { tap } from "../utils/haptics";
import ListSuggestions from "./ListSuggestions";

export type ListItem = { text: string; link?: string };
type ListData = { items: ListItem[]; numbered: boolean };

const CAP = 5;
// Shown at once on a second look (scrolling back, another screen); still kept live while shown.
// null = the list is gone.
const cache = new Map<string, ListData | null>();

const openLink = (l: string) => Linking.openURL(/^https?:\/\//i.test(l) ? l : `https://${l}`).catch(() => {});

/** Numbered or bulleted rows with hairline dividers; an item's link sits under it as its own tap. */
export function ListRows({ items, numbered, start = 0 }: { items: ListItem[]; numbered: boolean; start?: number }) {
  const { colors } = useTheme();
  return (
    <>
      {items.map((item, i) => (
        <View
          key={start + i}
          style={[st.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }]}
        >
          {numbered ? (
            <Text style={[st.num, { color: colors.primary }]}>{start + i + 1}</Text>
          ) : (
            <View style={[st.dot, { backgroundColor: colors.primary }]} />
          )}
          <View style={{ flex: 1 }}>
            <Text style={[st.text, { color: colors.text }]}>{item.text}</Text>
            {item.link ? (
              // Its own 36pt tap with room above and below, so it is hard to miss and hard to hit
              // by accident while scrolling or tapping the row's text.
              <Pressable
                onPress={() => { tap(); openLink(item.link!); }}
                hitSlop={{ top: 4, bottom: 4, left: 0, right: 16 }}
                style={({ pressed }) => [st.linkTap, pressed && { opacity: 0.6 }]}
                accessibilityRole="link"
                accessibilityLabel={`Open ${item.link}`}
              >
                <Text style={[st.link, { color: colors.linkText }]} numberOfLines={1}>
                  {item.link.replace(/^https?:\/\//i, "")}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ))}
    </>
  );
}

export default function PostList({
  url,
  authorUid,
  postId,
  takeSuggestions,
  onCollapse,
}: {
  url?: string | null;
  authorUid?: string | null;
  /** With takeSuggestions: the post's suggestions show under the list (components/ListSuggestions). */
  postId?: string | null;
  takeSuggestions?: boolean;
  onCollapse?: () => void;
}) {
  const { colors } = useTheme();
  const listId = parseListLink(url)?.listId ?? null;
  const key = listId && authorUid ? `${authorUid}/${listId}` : null;
  // undefined = still loading, null = deleted.
  const [data, setData] = useState<ListData | null | undefined>(() => (key && cache.has(key) ? cache.get(key) : undefined));
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!key || !authorUid || !listId) return;
    // Live, so an item the owner adds (a suggestion, an edit) shows here at once.
    return onSnapshot(
      doc(db, "Profiles", authorUid, "lists", listId),
      async (snap) => {
        const d = snap.data() as any;
        // The list's own "who sees it" still holds inside a post (lib/listVisibility): someone it
        // is not for sees nothing here, as if the post had no list.
        const vis = listVisibilityOf(d);
        const me = auth.currentUser?.uid ?? "";
        if (d && vis !== "public" && me !== authorUid) {
          let inCircle = false;
          if (vis === "friends") {
            try {
              const prof = (await getDoc(doc(db, "Profiles", authorUid))).data() as any;
              inCircle = Array.isArray(prof?.audienceUids) && prof.audienceUids.includes(me);
            } catch { /* unreadable profile: not in their circle */ }
          }
          if (!canSeeList(vis, { isOwner: false, inCircle, ownerPublic: false })) {
            const hidden = { items: [], numbered: false };
            cache.set(key, hidden);
            setData(hidden);
            return;
          }
        }
        const next: ListData | null = d
          ? {
              items: (Array.isArray(d.items) ? d.items : []).filter((i: any) => i && typeof i.text === "string" && i.text.trim()),
              numbered: d.style === "numbers",
            }
          : null;
        cache.set(key, next);
        setData(next);
      },
      // Unreadable is not the same as deleted: keep whatever was showing, else show nothing.
      () => setData((prev) => (prev === undefined ? { items: [], numbered: false } : prev))
    );
  }, [key, authorUid, listId]);

  if (!key) return null;
  const box = [st.box, { backgroundColor: colors.inputBg, borderColor: colors.border }];

  if (data === undefined) {
    // Placeholder of the folded size: the real list lands without shoving the feed around.
    return (
      <View style={box} accessibilityLabel="Loading list">
        {Array.from({ length: CAP }).map((_, i) => (
          <View key={i} style={[st.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }]}>
            <View style={[st.skelNum, { backgroundColor: colors.border }]} />
            <View style={[st.skelLine, { backgroundColor: colors.border, width: `${55 + ((i * 17) % 35)}%` }]} />
          </View>
        ))}
      </View>
    );
  }
  if (data === null) {
    return (
      <View style={box}>
        <Text style={[st.gone, { color: colors.subtle }]}>This list was deleted.</Text>
      </View>
    );
  }
  if (data.items.length === 0) return null;

  const shown = open ? data.items : data.items.slice(0, CAP);
  const long = data.items.length > CAP;
  return (
    <>
    <View style={box}>
      <ListRows items={shown} numbered={data.numbered} />
      {long ? (
        <Pressable
          onPress={() => {
            tap();
            if (!open) { setOpen(true); return; }
            setOpen(false);
            // After the fold has been laid out, so the scroll lands on the shorter post.
            if (onCollapse) requestAnimationFrame(() => onCollapse());
          }}
          style={[st.more, { borderTopColor: colors.border }]}
          accessibilityRole="button"
        >
          <Text style={[st.moreTxt, { color: colors.linkText }]}>{open ? "Show less" : `Show all ${data.items.length}`}</Text>
        </Pressable>
      ) : null}
    </View>
    {takeSuggestions && postId && authorUid && listId ? (
      <ListSuggestions ownerUid={authorUid} listId={listId} postId={postId} />
    ) : null}
    </>
  );
}

const st = StyleSheet.create({
  box: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 4, marginTop: 4, marginBottom: 8 },
  row: { flexDirection: "row", alignItems: "flex-start", gap: 12, paddingVertical: 11, minHeight: 45 },
  num: { width: 24, fontSize: 17, lineHeight: 23, fontWeight: "800", textAlign: "right", fontVariant: ["tabular-nums"] },
  dot: { width: 7, height: 7, borderRadius: 4, marginTop: 8, marginLeft: 6, marginRight: 3 },
  text: { fontSize: 16, lineHeight: 23, fontWeight: "500" },
  linkTap: { alignSelf: "flex-start", minHeight: 36, justifyContent: "center", marginTop: 2 },
  link: { fontSize: 14, lineHeight: 18, textDecorationLine: "underline" },
  more: { borderTopWidth: StyleSheet.hairlineWidth, minHeight: 44, alignItems: "center", justifyContent: "center" },
  moreTxt: { fontSize: 15, fontWeight: "700" },
  skelNum: { width: 18, height: 14, borderRadius: 4, marginTop: 5, marginLeft: 6, opacity: 0.6 },
  skelLine: { height: 14, borderRadius: 4, marginTop: 5, opacity: 0.6 },
  gone: { fontSize: 15, paddingVertical: 12, textAlign: "center" },
});
