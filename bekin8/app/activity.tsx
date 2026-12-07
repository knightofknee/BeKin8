// app/activity.tsx
// Notifications: the history behind the bell on Home. What happened around your posts and
// friendships (a comment, a new follower, a friend who joined), whether or not you take phone
// notifications for it. Beacon activity is not here; it lives in each beacon's chat. Opening the
// screen marks everything read. Everyone has this list; there is no switch to turn it off.
import { goTab } from "../lib/nav";
import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";
import { db } from "../firebase.config";
import { useAuth } from "../providers/AuthProvider";
import { useTheme } from "../providers/ThemeProvider";
import BottomBar from "../components/BottomBar";
import { SCREEN_PAD } from "../components/ui/layout";
import { clearActivity, markActivityRead, useActivity, type ActivityItem } from "../lib/activity";
import { selection, tap } from "../utils/haptics";
import UndoRow from "../components/UndoRow";
import { schedulePending, undoPending, usePendingUndo, useUndoOwner } from "../lib/pendingUndo";

const ICONS: Record<string, keyof typeof Ionicons.glyphMap> = {
  post_comment: "chatbubble-ellipses-outline",
  follow: "person-add-outline",
  friend: "people-outline",
};

function ago(ms: number): string {
  const mins = Math.floor((Date.now() - ms) / 60_000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  if (mins < 24 * 60) return `${Math.floor(mins / 60)}h`;
  if (mins < 7 * 24 * 60) return `${Math.floor(mins / (24 * 60))}d`;
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export default function ActivityScreen() {
  const router = useRouter();
  const { user, profile } = useAuth();
  const { colors } = useTheme();
  const uid = user?.uid ?? null;
  const { items: allItems, loaded } = useActivity(uid);
  // Clear: no confirm (Brian, 2026-12-06). The cleared ones go behind one Undo row and are only
  // deleted when you leave this screen (lib/pendingUndo); anything new that arrives still shows.
  const undoOwner = useUndoOwner();
  const pendingUndo = usePendingUndo();
  const clearKey = `activity-clear:${uid}`;
  const [clearedIds, setClearedIds] = useState<ReadonlySet<string>>(new Set());
  const clearHeld = pendingUndo.has(clearKey);
  // The cleared ones stay filtered after the Clear commits (backgrounding commits it while this
  // screen is still open, and the deletes take a moment to land); only Undo brings them back.
  const items = clearedIds.size ? allItems.filter((i) => !clearedIds.has(i.id)) : allItems;

  // Follow back, per follower. Same rule as the profile screen: only between two public profiles,
  // not for someone whose circle I am already in, and only while I do not follow them yet.
  // "can" shows the button; "following" is the label it turns into after a tap.
  const [followBack, setFollowBack] = useState<Record<string, "can" | "following">>({});
  const checkedRef = useRef(new Set<string>());
  const mePublic = profile?.publicProfile === true;
  const followerKey = items.filter((i) => i.type === "follow" && i.actorUid).map((i) => i.actorUid).join("|");
  useEffect(() => {
    checkedRef.current = new Set();
    setFollowBack({});
  }, [uid, mePublic]);
  useEffect(() => {
    if (!uid || !mePublic || !followerKey) return;
    followerKey.split("|").forEach((them) => {
      if (them === uid || checkedRef.current.has(them)) return;
      checkedRef.current.add(them);
      Promise.all([getDoc(doc(db, "Profiles", them)), getDoc(doc(db, "Follows", `${uid}_${them}`))])
        .then(([prof, follow]) => {
          const p = prof.data() as any;
          const inCircle = Array.isArray(p?.audienceUids) && p.audienceUids.includes(uid);
          if (p?.publicProfile === true && !inCircle && !follow.exists()) setFollowBack((prev) => ({ ...prev, [them]: "can" }));
        })
        .catch(() => { checkedRef.current.delete(them); });
    });
  }, [uid, mePublic, followerKey]);

  const follow = async (them: string) => {
    if (!uid || followBack[them] !== "can") return;
    selection();
    setFollowBack((prev) => ({ ...prev, [them]: "following" }));
    try {
      await setDoc(doc(db, "Follows", `${uid}_${them}`), { followerUid: uid, followeeUid: them, createdAt: serverTimestamp() });
    } catch (e: any) {
      setFollowBack((prev) => ({ ...prev, [them]: "can" }));
      Alert.alert("Couldn't follow", e?.code === "permission-denied" ? "This profile is not open to follows right now." : "Try again in a moment.");
    }
  };

  // Seen = read. A beat after it renders, so the unread dots are visible on arrival.
  const unreadKey = items.filter((i) => !i.read).map((i) => i.id).join("|");
  useEffect(() => {
    if (!unreadKey) return;
    const t = setTimeout(() => markActivityRead(unreadKey.split("|")), 1200);
    return () => clearTimeout(t);
  }, [unreadKey]);

  const open = (a: ActivityItem) => {
    tap();
    if ((a.type === "list_suggestion" || a.type === "suggestion_added") && a.data.postId) {
      // Made on a post: the post, where the suggestions are.
      goTab(`/feed?postId=${encodeURIComponent(a.data.postId)}` as any);
    } else if ((a.type === "list_suggestion" || a.type === "suggestion_added") && a.data.username) {
      // Made on the profile: the list there.
      router.push({ pathname: "/profile/[username]", params: { username: a.data.username, ...(a.data.list ? { list: a.data.list } : {}) } });
    } else if (a.type === "post_comment" && a.data.postId) {
      goTab(`/feed?postId=${encodeURIComponent(a.data.postId)}${a.data.commentId ? `&commentId=${encodeURIComponent(a.data.commentId)}` : ""}` as any);
    } else if (a.data.username) {
      router.push(`/profile/${a.data.username}`);
    } else if (a.type === "friend") {
      goTab("/friends");
    }
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={["top", "left", "right"]}>
      <View style={[st.header, { borderBottomColor: colors.border }]}>
        <Pressable onPress={() => { tap(); router.canGoBack() ? router.back() : goTab("/home"); }} hitSlop={12} accessibilityRole="button" accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={26} color={colors.text} />
        </Pressable>
        <Text style={[st.title, { color: colors.text }]}>Notifications</Text>
        {items.length ? (
          <Pressable onPress={() => {
            selection();
            const ids = [...clearedIds, ...items.map((i) => i.id)];
            setClearedIds(new Set(ids));
            schedulePending(clearKey, {
              label: `Cleared ${ids.length} notification${ids.length === 1 ? "" : "s"}`,
              owner: undoOwner,
              commit: () => clearActivity(ids),
            });
          }} hitSlop={10} accessibilityRole="button">
            <Text style={[st.clear, { color: colors.primary }]}>Clear</Text>
          </Pressable>
        ) : (
          <View style={{ width: 44 }} />
        )}
      </View>
      <FlatList
        data={items}
        keyExtractor={(i) => i.id}
        contentContainerStyle={{ padding: SCREEN_PAD, paddingBottom: 110 }}
        ListHeaderComponent={clearHeld ? (
          <UndoRow
            label={pendingUndo.get(clearKey)!.label}
            onUndo={() => { undoPending(clearKey); setClearedIds(new Set()); }}
            style={[st.row, { backgroundColor: colors.card, borderColor: colors.border, paddingVertical: 4, marginBottom: 8 }]}
          />
        ) : null}
        ListEmptyComponent={clearHeld ? null : loaded ? <Text style={[st.empty, { color: colors.subtle }]}>Nothing yet.</Text> : <ActivityIndicator style={{ marginTop: 40 }} color={colors.subtle} />}
        renderItem={({ item }) => (
          <Pressable
            onPress={() => open(item)}
            style={({ pressed }) => [st.row, { backgroundColor: colors.card, borderColor: colors.border }, pressed && { opacity: 0.85 }]}
            accessibilityRole="button"
          >
            <Ionicons name={ICONS[item.type] ?? "notifications-outline"} size={20} color={colors.primary} style={{ marginTop: 1 }} />
            <View style={{ flex: 1 }}>
              <Text style={[st.rowTitle, { color: colors.text }]}>{item.title}</Text>
              {item.body ? <Text style={[st.rowBody, { color: colors.subtle }]} numberOfLines={2}>{item.body}</Text> : null}
              {item.type === "follow" && followBack[item.actorUid] === "can" ? (
                <Pressable
                  onPress={() => follow(item.actorUid)}
                  hitSlop={6}
                  style={({ pressed }) => [st.followBtn, { backgroundColor: colors.primary }, pressed && { opacity: 0.85 }]}
                  accessibilityRole="button"
                >
                  <Text style={st.followBtnTxt}>Follow back</Text>
                </Pressable>
              ) : item.type === "follow" && followBack[item.actorUid] === "following" ? (
                <Text style={[st.followingTxt, { color: colors.subtle }]}>Following</Text>
              ) : null}
            </View>
            <View style={st.rowRight}>
              <Text style={[st.when, { color: colors.subtle }]}>{ago(item.at)}</Text>
              {item.read ? null : <View style={[st.dot, { backgroundColor: colors.primary }]} />}
            </View>
          </Pressable>
        )}
        ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
      />
      <BottomBar />
    </SafeAreaView>
  );
}

const st = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  title: { fontSize: 18, fontWeight: "800" },
  clear: { fontSize: 15, fontWeight: "700", width: 44, textAlign: "right" },
  empty: { textAlign: "center", marginTop: 30, fontSize: 15 },
  row: { flexDirection: "row", gap: 12, borderWidth: 1, borderRadius: 14, padding: 14 },
  rowTitle: { fontSize: 15, fontWeight: "700", lineHeight: 20 },
  rowBody: { fontSize: 14, lineHeight: 19, marginTop: 2 },
  followBtn: { alignSelf: "flex-start", marginTop: 8, paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999 },
  followBtnTxt: { color: "#fff", fontSize: 14, fontWeight: "800" },
  followingTxt: { marginTop: 8, fontSize: 14, fontWeight: "700" },
  rowRight: { alignItems: "flex-end", gap: 6 },
  when: { fontSize: 12 },
  dot: { width: 9, height: 9, borderRadius: 5 },
});
