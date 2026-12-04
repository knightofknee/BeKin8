// components/GroupTextSheet.tsx
// "Text a group" on Friends: one group text carrying MY FRIEND LINK to several people at once, so
// a whole friend group can come over together. Everyone who taps the link is connected to me, new
// to BeKin or not. Same "text friends" list as sharing a beacon (lib/beaconShare, kept on this
// phone only); the composer opens with just the link and the sender writes their own words.
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Alert, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../providers/ThemeProvider";
import { useAuth } from "../providers/AuthProvider";
import { collection, getDocs, query, where } from "firebase/firestore";
import { db } from "../firebase.config";
import { composeBeaconText, getBeaconShareUrl, getGroupInviteUrl, loadTextFriends, pickTextFriends, saveTextFriends, textBeacon, type TextFriend } from "../lib/beaconShare";
import { parseTimePoll } from "../lib/timePoll";
import { track } from "../lib/analytics";
import { press, success, tap } from "../utils/haptics";

export const canTextGroup = Platform.OS !== "web";

export default function GroupTextSheet({ visible, onClose }: { visible: boolean; onClose: () => void; inviteCode?: string | null }) {
  const { colors } = useTheme();
  const { user, profile } = useAuth();
  const insets = useSafeAreaInsets();
  const uid = user?.uid ?? null;
  const [friends, setFriends] = useState<TextFriend[]>([]);
  const [busy, setBusy] = useState<"pick" | "text" | null>(null);

  useEffect(() => {
    if (visible && uid) loadTextFriends(uid).then(setFriends);
  }, [visible, uid]);

  const update = (next: TextFriend[]) => {
    setFriends(next);
    if (uid) void saveTextFriends(uid, next);
  };

  const add = async () => {
    if (busy) return;
    tap();
    setBusy("pick");
    const res = await pickTextFriends(friends, update);
    setBusy(null);
    if (res === "no-phone") Alert.alert("No phone number", "That contact has no phone number to text.");
    else if (res === "denied") Alert.alert("Contacts are off", "Allow contacts for BeKin in Settings to pick people to text.");
    else if (res === "unavailable") Alert.alert("Can't open contacts", "Use Share instead, and pick people in your messaging app.");
  };

  const selected = friends.filter((f) => f.on);

  // What goes out. With a beacon lit, it is that beacon's own link: the page they open has its
  // chat, RSVP and time vote, and they take part from there. With nothing lit, a group invite
  // link. Either way, everyone who joins through it is connected to each other, not only to me.
  const send = async () => {
    if (busy || !uid || !selected.length) return;
    press();
    setBusy("text");
    let body: string | null = null;
    try {
      const mine = await getDocs(query(collection(db, "Beacons"), where("ownerUid", "==", uid), where("active", "==", true)));
      const now = Date.now();
      const live = mine.docs
        .map((d) => ({ id: d.id, x: d.data() as any }))
        .filter(({ x }) => !x.rallyOf && (!(x.expiresAt?.toMillis?.() > 0) || x.expiresAt.toMillis() > now))
        .sort((a, b) => (b.x.updatedAt?.toMillis?.() ?? 0) - (a.x.updatedAt?.toMillis?.() ?? 0))[0];
      if (live) {
        const url = await getBeaconShareUrl(uid, live.id);
        const poll = parseTimePoll(live.x.timePoll);
        if (url) {
          body = composeBeaconText(
            {
              id: live.id,
              ownerName: profile?.displayName || profile?.username || "",
              startAt: new Date(live.x.startAt?.toMillis?.() ?? now),
              timeHHmm: typeof live.x.timeHHmm === "string" ? live.x.timeHHmm : null,
              message: live.x.message || live.x.details || "",
              pollOptions: poll?.status === "open" ? poll.options : null,
            },
            url
          );
        }
      }
    } catch {
      // fall through to the plain group invite
    }
    if (!body) body = await getGroupInviteUrl(uid);
    if (!body) {
      setBusy(null);
      Alert.alert("Couldn't make your link", "Check your connection and try again.");
      return;
    }
    const res = await textBeacon(selected.map((f) => f.phone), body);
    setBusy(null);
    if (res === "sent") {
      track("invite_share", { source: "group_text", count: selected.length });
      success();
      onClose();
    } else if (res === "unavailable") {
      Alert.alert("This device can't send texts", "Use Share instead and pick how to send it.");
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={st.backdrop} onPress={onClose} accessibilityLabel="Close" />
      <View style={[st.sheet, { backgroundColor: colors.card, paddingBottom: Math.max(insets.bottom, 12) + 8 }]}>
        <View style={st.headerRow}>
          <Text style={[st.title, { color: colors.text }]}>Text a group</Text>
          <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close">
            <Ionicons name="close" size={24} color={colors.subtle} />
          </Pressable>
        </View>
        <Text style={[st.sub, { color: colors.subtle }]}>
          One group text with your link. Everyone who joins through it is connected to you and to each other. With your beacon lit, the link opens its chat on a web page.
        </Text>
        <ScrollView style={st.chipsScroll} contentContainerStyle={st.chips} keyboardShouldPersistTaps="handled">
          {friends.map((f) => (
            <View key={f.id} style={st.chipWrap}>
              <Pressable
                onPress={() => { tap(); update(friends.map((x) => (x.id === f.id ? { ...x, on: !x.on } : x))); }}
                style={[st.chip, { borderColor: f.on ? colors.primary : colors.border, backgroundColor: f.on ? colors.primary + "22" : "transparent" }]}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: f.on }}
                accessibilityLabel={f.name}
              >
                <Ionicons name={f.on ? "checkmark-circle" : "ellipse-outline"} size={17} color={f.on ? colors.primary : colors.subtle} />
                <Text style={[st.chipTxt, { color: colors.text }]} numberOfLines={1}>{f.name}</Text>
              </Pressable>
              <Pressable
                onPress={() => { tap(); update(friends.filter((x) => x.id !== f.id)); }}
                hitSlop={6}
                style={[st.chipX, { backgroundColor: colors.card, borderColor: colors.border }]}
                accessibilityRole="button"
                accessibilityLabel={`Remove ${f.name} from your text list`}
              >
                <Ionicons name="close" size={12} color={colors.subtle} />
              </Pressable>
            </View>
          ))}
          <Pressable onPress={add} style={[st.chip, { borderColor: colors.border, borderStyle: "dashed" }]} accessibilityRole="button" accessibilityLabel="Add people from your contacts">
            {busy === "pick" ? <ActivityIndicator size="small" color={colors.primary} /> : <Ionicons name="add" size={18} color={colors.primary} />}
            <Text style={[st.chipTxt, { color: colors.primary }]}>Add from contacts</Text>
          </Pressable>
        </ScrollView>
        <Pressable
          onPress={send}
          disabled={!!busy || !selected.length}
          style={({ pressed }) => [st.primary, { backgroundColor: colors.primary }, !selected.length && { opacity: 0.4 }, pressed && { opacity: 0.85 }]}
          accessibilityRole="button"
          accessibilityState={{ disabled: !selected.length }}
        >
          {busy === "text" ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <>
              <Ionicons name="chatbubbles-outline" size={18} color="#fff" />
              <Text style={st.primaryTxt}>{selected.length === 1 ? "Send text" : "Send group text"}</Text>
            </>
          )}
        </Pressable>
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)" },
  sheet: { borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: 18, paddingTop: 16 },
  headerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { fontSize: 20, fontWeight: "800" },
  sub: { fontSize: 14, lineHeight: 20, marginTop: 6 },
  chipsScroll: { maxHeight: 190, marginTop: 12 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 10, paddingTop: 7, paddingRight: 7 },
  chipWrap: { position: "relative" },
  chipX: { position: "absolute", top: -7, right: -7, width: 20, height: 20, borderRadius: 10, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, height: 38, maxWidth: 220 },
  chipTxt: { fontSize: 14, fontWeight: "600", flexShrink: 1 },
  fine: { fontSize: 12, lineHeight: 17, marginTop: 8 },
  primary: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderRadius: 14, minHeight: 50, marginTop: 12 },
  primaryTxt: { color: "#fff", fontSize: 16, fontWeight: "800" },
});
