// app/blocked.tsx
// Everyone I blocked, newest first, each with Unblock (Advanced Settings > Blocked users). A search
// box narrows it by username or name. Names come from the listBlockedUsers callable, because a
// blocked person's profile is not readable from the app (functions/src/blockedUsers.ts).
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { deleteDoc, doc, serverTimestamp, setDoc } from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";
import { auth, db } from "../firebase.config";
import { useTheme } from "../providers/ThemeProvider";
import { SCREEN_PAD } from "../components/ui/layout";
import { selection, tap } from "../utils/haptics";
import { goTab } from "../lib/nav";
import UndoRow from "../components/UndoRow";
import { schedulePending, undoPending, usePendingUndo, useUndoOwner } from "../lib/pendingUndo";

type Blocked = { uid: string; username: string; displayName: string; blockedAt: number };

export default function BlockedScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const [users, setUsers] = useState<Blocked[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [q, setQ] = useState("");

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const res = await httpsCallable<unknown, { users: Blocked[] }>(getFunctions(), "listBlockedUsers")({});
      setUsers(res.data?.users ?? []);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase().replace(/^@/, "");
    if (!users || !t) return users ?? [];
    return users.filter((u) => u.username.toLowerCase().includes(t) || u.displayName.toLowerCase().includes(t));
  }, [users, q]);

  // Unblock happens right away and turns the row into an Undo row that blocks them again; the row
  // stays until you leave this screen (lib/pendingUndo; Brian, 2026-12-06).
  const undoOwner = useUndoOwner();
  const pendingUndo = usePendingUndo();
  const unblock = async (u: Blocked) => {
    const me = auth.currentUser?.uid;
    if (!me) return;
    selection();
    const ref = doc(db, "users", me, "blocks", u.uid);
    try {
      await deleteDoc(ref);
    } catch (e: any) {
      Alert.alert("Couldn't unblock", e?.message ?? "Check your connection and try again.");
      return;
    }
    // Unblocked for real right away; Undo blocks them again (Brian, 2026-12-06).
    schedulePending(`unblock:${u.uid}`, {
      label: `Unblocked ${u.displayName || u.username || "them"}`,
      owner: undoOwner,
      commit: () => setUsers((prev) => (prev ?? []).filter((x) => x.uid !== u.uid)),
      onUndo: () => setDoc(ref, { blockedAt: serverTimestamp() }),
    });
  };

  return (
    <SafeAreaView style={[st.safe, { backgroundColor: colors.bg }]} edges={["top", "left", "right"]}>
      <View style={[st.header, { backgroundColor: colors.card, borderBottomColor: colors.border }]}>
        <Pressable
          onPress={() => { tap(); router.canGoBack() ? router.back() : goTab("/settings"); }}
          hitSlop={8}
          style={st.side}
          accessibilityRole="button"
        >
          <Text style={[st.back, { color: colors.primary }]}>{"← Back"}</Text>
        </Pressable>
        <Text style={[st.title, { color: colors.text }]}>Blocked</Text>
        <View style={st.side} />
      </View>

      {users && users.length > 0 ? (
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder="Search by username"
          placeholderTextColor={colors.subtle}
          autoCapitalize="none"
          autoCorrect={false}
          clearButtonMode="while-editing"
          style={[st.search, { color: colors.text, backgroundColor: colors.inputBg, borderColor: colors.border }]}
        />
      ) : null}

      <FlatList
        data={shown}
        keyExtractor={(u) => u.uid}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: SCREEN_PAD, paddingBottom: 60 }}
        ListEmptyComponent={
          failed ? (
            <View style={st.empty}>
              <Text style={[st.emptyTxt, { color: colors.text }]}>Couldn{"’"}t load your blocked list</Text>
              <Pressable onPress={() => { tap(); load(); }} style={st.retry} accessibilityRole="button">
                <Text style={[st.retryTxt, { color: colors.primary }]}>Try again</Text>
              </Pressable>
            </View>
          ) : !users ? (
            <ActivityIndicator style={{ marginTop: 40 }} color={colors.subtle} />
          ) : (
            <Text style={[st.emptyTxt, st.empty, { color: colors.subtle }]}>
              {users.length ? "No one by that name." : "You haven’t blocked anyone."}
            </Text>
          )
        }
        extraData={pendingUndo}
        renderItem={({ item }) => pendingUndo.get(`unblock:${item.uid}`) ? (
          <UndoRow
            label={pendingUndo.get(`unblock:${item.uid}`)!.label}
            onUndo={() => undoPending(`unblock:${item.uid}`)}
            style={[st.row, { borderBottomColor: colors.border }]}
          />
        ) : (
          <View style={[st.row, { borderBottomColor: colors.border }]}>
            <View style={{ flex: 1 }}>
              <Text style={[st.name, { color: colors.text }]} numberOfLines={1}>
                {item.displayName || item.username || "Deleted account"}
              </Text>
              {item.username ? (
                <Text style={[st.handle, { color: colors.subtle }]} numberOfLines={1}>@{item.username}</Text>
              ) : null}
            </View>
            <Pressable
              onPress={() => unblock(item)}
              style={({ pressed }) => [st.btn, { borderColor: colors.primary }, pressed && { opacity: 0.6 }]}
              accessibilityRole="button"
              accessibilityLabel={`Unblock ${item.username || item.displayName}`}
            >
              <Text style={[st.btnTxt, { color: colors.primary }]}>Unblock</Text>
            </Pressable>
          </View>
        )}
      />
    </SafeAreaView>
  );
}

const st = StyleSheet.create({
  safe: { flex: 1 },
  header: { height: 52, paddingHorizontal: 12, borderBottomWidth: 1, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  side: { width: 72, minHeight: 44, justifyContent: "center" },
  back: { fontWeight: "800", fontSize: 16 },
  title: { fontWeight: "800", fontSize: 18, textAlign: "center" },
  search: { marginHorizontal: SCREEN_PAD, marginTop: 14, marginBottom: 4, height: 44, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, fontSize: 16 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  name: { fontSize: 16, fontWeight: "700" },
  handle: { fontSize: 14, marginTop: 2 },
  btn: { minWidth: 96, height: 40, borderRadius: 10, borderWidth: 1.5, alignItems: "center", justifyContent: "center", paddingHorizontal: 14 },
  btnTxt: { fontSize: 15, fontWeight: "800" },
  empty: { marginTop: 40, alignItems: "center" },
  emptyTxt: { fontSize: 16, textAlign: "center" },
  retry: { marginTop: 12, minHeight: 44, justifyContent: "center", paddingHorizontal: 16 },
  retryTxt: { fontSize: 16, fontWeight: "700" },
});
