import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  Alert,
  Pressable,
  ActivityIndicator,
  ScrollView,
  Switch,
  Linking,
  TextInput,
} from "react-native";
import { WEB_WHITE_KNOB } from "@/components/ui/webSwitch";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { auth, db } from "../firebase.config";
import {
  doc,
  onSnapshot,
  setDoc,
  serverTimestamp,
  getDoc,
  deleteDoc,
} from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";
import { signOut } from "firebase/auth";
import BottomBar from "../components/BottomBar";
import { SCREEN_PAD } from "../components/ui/layout";
import { Ionicons } from "@expo/vector-icons";
import { useTheme, type ThemePref } from "../providers/ThemeProvider";
import { selection } from "../utils/haptics";
import { makeNameShuffler, ucsNamePeek } from "../lib/ucs/api";

const FEEDBACK_URL = "https://forms.gle/7Lyih79emL37g2ke8";

export default function AdvancedSettingsScreen() {
  const { colors, pref, setPref } = useTheme();
  const router = useRouter();
  const functions = getFunctions();

  // Their name on the Universal Complaint System (complaint posts). Shuffle swaps it; once they
  // have posted under a name, the next one applies to new complaints only. No limit on changes.
  const [complaintName, setComplaintName] = useState<string | null>(null);
  const complaintNameRef = useRef<string | null>(null);
  complaintNameRef.current = complaintName;
  // Peek only: asking the normal way would sign up everyone who opens this screen (the theme
  // picker lives here too). No name yet means they have not used complaint mode: no row.
  useEffect(() => {
    ucsNamePeek().then(setComplaintName).catch(() => {});
  }, []);
  const [shuffling, setShuffling] = useState(false);
  const shuffleComplaintName = useMemo(
    () => makeNameShuffler(() => complaintNameRef.current, setComplaintName, (msg) => Alert.alert("Couldn't change your name", msg), setShuffling),
    []
  );

  // Friends-of-friends posts opt-in (symmetric; lives on Profiles/{uid}.friendsOfFriendsPosts)
  const [fofEnabled, setFofEnabled] = useState(false);
  const [fofBusy, setFofBusy] = useState(false);

  useEffect(() => {
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    const unsub = onSnapshot(doc(db, "Profiles", uid), (snap) => {
      if (snap.exists()) setFofEnabled(!!(snap.data() as any)?.friendsOfFriendsPosts);
      if (snap.exists()) setPublicOn((snap.data() as any)?.publicProfile === true);
    });
    return unsub;
  }, []);

  // Public profile (Profiles/{uid}.publicProfile): anyone public can see my posts and follow me, I
  // can follow them, and the nav bar gains the Search tab. Hidden here for now on purpose.
  const [publicOn, setPublicOn] = useState(false);
  const [publicBusy, setPublicBusy] = useState(false);
  const setPublic = async (val: boolean) => {
    const uid = auth.currentUser?.uid;
    if (!uid || publicBusy) return;
    setPublicOn(val);
    setPublicBusy(true);
    try {
      await setDoc(doc(db, "Profiles", uid), { publicProfile: val, updatedAt: serverTimestamp() }, { merge: true });
    } catch {
      setPublicOn(!val);
      Alert.alert("That didn't save", "Check your connection and try again.");
    } finally {
      setPublicBusy(false);
    }
  };
  const handleTogglePublic = (val: boolean) => {
    selection();
    if (!val) { void setPublic(false); return; }
    // Going public opens up everything already posted, in one tap: say so first.
    Alert.alert(
      "Make your profile public?",
      "Everything you have posted, past posts and complaints on your profile included, becomes visible to anyone with a public profile. Your beacons stay friends only.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Go public", onPress: () => void setPublic(true) },
      ]
    );
  };

  const handleToggleFriendsOfFriends = async (val: boolean) => {
    selection();
    const uid = auth.currentUser?.uid;
    if (!uid || fofBusy) return;
    setFofEnabled(val);
    setFofBusy(true);
    try {
      await setDoc(doc(db, "Profiles", uid), { friendsOfFriendsPosts: val, updatedAt: serverTimestamp() }, { merge: true });
    } catch {
      setFofEnabled(!val);
    } finally {
      setFofBusy(false);
    }
  };

  // Unblock a user
  const [unblockInput, setUnblockInput] = useState("");
  const [unblockBusy, setUnblockBusy] = useState(false);
  const [unblockMsg, setUnblockMsg] = useState<{ text: string; type: "error" | "success" | null }>({ text: "", type: null });

  const handleUnblock = async () => {
    selection();
    const me = auth.currentUser?.uid;
    if (!me || unblockBusy) return;

    const input = unblockInput.trim();
    if (!input) {
      setUnblockMsg({ text: "Enter a username.", type: "error" });
      return;
    }

    setUnblockBusy(true);
    setUnblockMsg({ text: "", type: null });
    try {
      // Resolve username -> uid SERVER-SIDE (same as friends.tsx). Profiles are audience-scoped
      // now, and a blocked user is precisely someone whose profile this client cannot read, so the
      // old direct Profiles query would always fail here. The callable returns only uid + username.
      const resolved = await httpsCallable<{ username: string }, { found: boolean; uid?: string; username?: string }>(
        getFunctions(),
        "resolveUsername"
      )({ username: input });

      if (!resolved.data?.found || !resolved.data.uid) {
        setUnblockMsg({ text: "User not found.", type: "error" });
        return;
      }

      const targetUid = resolved.data.uid;
      const targetUsername = resolved.data.username || input;

      // deleteDoc on a missing doc succeeds (no-op), so confirm the block exists first, else we'd
      // falsely report "Unblocked" for someone who was never blocked.
      const blockRef = doc(db, "users", me, "blocks", targetUid);
      const blockSnap = await getDoc(blockRef);
      if (!blockSnap.exists()) {
        setUnblockMsg({ text: `${targetUsername} isn't blocked.`, type: "error" });
        return;
      }
      await deleteDoc(blockRef);

      setUnblockInput("");
      setUnblockMsg({ text: `Unblocked ${targetUsername}`, type: "success" });
    } catch {
      setUnblockMsg({ text: "No blocked user with that username", type: "error" });
    } finally {
      setUnblockBusy(false);
    }
  };

  // Delete account
  const [deleteBusy, setDeleteBusy] = useState(false);

  const confirmDelete = () => {
    Alert.alert(
      "Delete Account",
      "This permanently removes your account and personal data. This cannot be undone.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Delete", style: "destructive", onPress: doDelete },
      ]
    );
  };

  const doDelete = async () => {
    try {
      setDeleteBusy(true);
      const call = httpsCallable(functions, "deleteAccountDataV2");
      await call({});
      try {
        await signOut(auth);
      } catch {}
      Alert.alert("Account deleted", "Your account and data have been removed.");
      router.replace("/");
    } catch (e: any) {
      Alert.alert("Delete failed", e?.message ?? "Try again.");
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <>
      <SafeAreaView style={[s.safe, { backgroundColor: colors.bg }]} edges={["top", "left", "right"]}>
        <View style={[s.header, { backgroundColor: colors.card, borderBottomColor: colors.border }]}>
          <Pressable onPress={() => router.back()} hitSlop={8}>
            <Text style={[s.back, { color: colors.primary }]}>{`← Back`}</Text>
          </Pressable>
          <Text style={[s.title, { color: colors.text }]}>Advanced</Text>
          <View style={{ width: 48 }} />
        </View>

        <ScrollView style={s.body} contentContainerStyle={s.bodyContent} keyboardShouldPersistTaps="handled">
          <Text style={[s.h2, { color: colors.text }]}>Friends of friends</Text>
          <View style={[s.row, s.rowBetween, { borderBottomColor: colors.border }]}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={[s.link, { color: colors.primary }]}>See friends-of-friends posts</Text>
              <Text style={[s.rowSub, { color: colors.subtle }]}>
                Adds posts from friends of your friends to your feed. Only applies to people who turn this on too, and they will see your posts as well.
              </Text>
            </View>
            <Switch
              value={fofEnabled}
              onValueChange={handleToggleFriendsOfFriends}
              disabled={fofBusy}
              trackColor={{ false: colors.border, true: colors.primary }}
              thumbColor="#fff"
              {...WEB_WHITE_KNOB}
            />
          </View>
          <View style={[s.row, s.rowBetween, { borderBottomColor: colors.border }]}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={[s.link, { color: colors.primary }]}>Public profile</Text>
              <Text style={[s.rowSub, { color: colors.subtle }]}>
                Anyone with a public profile can see your posts and follow you, and you can follow them. Adds a Search tab with posts from public profiles. Your beacons stay friends only.
              </Text>
            </View>
            <Switch
              value={publicOn}
              onValueChange={handleTogglePublic}
              disabled={publicBusy}
              trackColor={{ false: colors.border, true: colors.primary }}
              thumbColor="#fff"
              accessibilityLabel="Public profile"
              {...WEB_WHITE_KNOB}
            />
          </View>

          <View style={[s.divider, { backgroundColor: colors.border }]} />

          {complaintName ? (
            <>
              <Text style={[s.h2, { color: colors.text }]}>Complaints</Text>
              <View style={[s.row, s.rowBetween, { borderBottomColor: colors.border }]}>
                <View style={{ flex: 1, paddingRight: 12 }}>
                  <Text style={[s.link, { color: colors.text }]}>{complaintName ?? "Complaint name"}</Text>
                  <Text style={[s.rowSub, { color: colors.subtle }]}>
                    Your name on the Universal Complaint System. Complaints you already posted keep the name they went up under.
                  </Text>
                </View>
                <Pressable onPress={() => { selection(); shuffleComplaintName(); }} disabled={!complaintName || shuffling} hitSlop={8} accessibilityRole="button" accessibilityLabel="Shuffle your complaint name" accessibilityState={{ busy: shuffling }}>
                  {/* While working, the word stays in place but invisible so nothing shifts. */}
                  <Text style={[s.link, { color: colors.primary, opacity: shuffling ? 0 : complaintName ? 1 : 0.4 }]}>Shuffle</Text>
                  {shuffling ? <ActivityIndicator size="small" color={colors.primary} style={StyleSheet.absoluteFill} /> : null}
                </Pressable>
              </View>

              <View style={[s.divider, { backgroundColor: colors.border }]} />
            </>
          ) : null}

          <Text style={[s.h2, { color: colors.text }]}>Appearance</Text>
          {/* Theme: System (follow the phone's light/dark setting), Light, or Dark. Lived on the
              Settings screen beside Edit Profile until 2026-11-26. */}
          <View style={[s.themeRow, { backgroundColor: colors.inputBg, borderColor: colors.border }]} accessibilityRole="radiogroup">
            {THEME_OPTIONS.map((o) => {
              const on = pref === o.key;
              return (
                <Pressable
                  key={o.key}
                  onPress={() => { selection(); setPref(o.key); }}
                  style={[s.themeSeg, on && { backgroundColor: colors.primary }]}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={`${o.label} theme`}
                >
                  <Ionicons name={o.icon} size={16} color={on ? "#FFFFFF" : colors.subtle} />
                  <Text style={[s.themeSegTxt, { color: on ? "#FFFFFF" : colors.text }]}>{o.label}</Text>
                </Pressable>
              );
            })}
          </View>

          <View style={[s.divider, { backgroundColor: colors.border }]} />

          <Text style={[s.h2, { color: colors.text }]}>Additional</Text>
          <View style={[s.row, { borderBottomColor: colors.border }]}>
            <Text style={[s.link, { color: colors.primary }]}>Unblock a user</Text>
            <Text style={[s.rowSub, { color: colors.subtle, marginTop: 4 }]}>
              Enter the username of someone you blocked to unblock them.
            </Text>
            <View style={s.unblockRow}>
              <TextInput
                value={unblockInput}
                onChangeText={setUnblockInput}
                placeholder="username"
                placeholderTextColor={colors.subtle}
                autoCapitalize="none"
                autoCorrect={false}
                editable={!unblockBusy}
                style={[s.input, { color: colors.text, backgroundColor: colors.inputBg, borderColor: colors.border }]}
                onSubmitEditing={handleUnblock}
                returnKeyType="done"
              />
              <Pressable
                onPress={handleUnblock}
                disabled={unblockBusy}
                style={[s.unblockBtn, { backgroundColor: colors.primary }, unblockBusy && { opacity: 0.6 }]}
              >
                {unblockBusy ? <ActivityIndicator color="#fff" size="small" /> : <Text style={s.buttonText}>Unblock</Text>}
              </Pressable>
            </View>
            {unblockMsg.type ? (
              <Text style={[s.unblockMsg, { color: unblockMsg.type === "error" ? colors.danger : colors.primary }]}>
                {unblockMsg.text}
              </Text>
            ) : null}
          </View>

          <View style={[s.divider, { backgroundColor: colors.border }]} />

          <Text style={[s.h2, { color: colors.text }]}>Contact</Text>
          <Pressable style={[s.row, { borderBottomColor: colors.border }]} onPress={() => Linking.openURL(FEEDBACK_URL).catch(() => {})}>
            <Text style={[s.link, { color: colors.primary }]}>Send feedback</Text>
          </Pressable>

          <View style={[s.divider, { backgroundColor: colors.border }]} />

          <Text style={[s.h2, { color: colors.text }]}>Legal</Text>
          <Pressable style={[s.row, { borderBottomColor: colors.border }]} onPress={() => router.push("/legal/privacy")}>
            <Text style={[s.link, { color: colors.primary }]}>Privacy Policy</Text>
          </Pressable>
          <Pressable style={[s.row, { borderBottomColor: colors.border }]} onPress={() => router.push("/legal/terms")}>
            <Text style={[s.link, { color: colors.primary }]}>Terms of Service</Text>
          </Pressable>
          <Pressable style={[s.row, { borderBottomColor: colors.border }]} onPress={() => router.push("/legal/guidelines")}>
            <Text style={[s.link, { color: colors.primary }]}>Community Guidelines</Text>
          </Pressable>

          <View style={[s.divider, { backgroundColor: colors.border }]} />

          <Text style={[s.h2, { color: colors.text }]}>Danger zone</Text>
          <Pressable style={[s.button, { backgroundColor: colors.danger }]} onPress={confirmDelete} disabled={deleteBusy}>
            {deleteBusy ? <ActivityIndicator color="#fff" /> : <Text style={s.buttonText}>Delete Account</Text>}
          </Pressable>
        </ScrollView>
      </SafeAreaView>
      <BottomBar />
    </>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1 },
  header: {
    height: 52, paddingHorizontal: 12, borderBottomWidth: 1,
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
  },
  back: { fontWeight: "800", fontSize: 16, width: 48 },
  title: { fontWeight: "800", fontSize: 18, textAlign: "center" },
  body: { flex: 1 },
  // paddingTop 20 gives the FIRST section heading the same breathing room below the header's
  // border that later sections get below their dividers (divider marginVertical is 20).
  bodyContent: { padding: SCREEN_PAD, paddingTop: 20, paddingBottom: 120 },
  h2: { fontSize: 18, fontWeight: "800", marginBottom: 6 },
  row: { paddingVertical: 14, borderBottomWidth: 1 },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  rowSub: { fontSize: 14 },
  link: { fontSize: 16, fontWeight: "700" },
  divider: { height: 1, marginVertical: 20 },
  themeRow: { flexDirection: "row", borderRadius: 12, borderWidth: 1, padding: 4, gap: 4, marginTop: 10 },
  themeSeg: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 10, borderRadius: 9 },
  themeSegTxt: { fontSize: 15, fontWeight: "700" },
  button: { padding: 14, borderRadius: 12, alignItems: "center" },
  buttonText: { color: "#fff", fontSize: 16, fontWeight: "800" },
  unblockRow: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 10 },
  input: {
    flex: 1,
    height: 44,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    fontSize: 16,
  },
  unblockBtn: {
    height: 44,
    paddingHorizontal: 18,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  unblockMsg: { marginTop: 8, fontSize: 14, fontWeight: "600" },
});

const THEME_OPTIONS: { key: ThemePref; label: string; icon: React.ComponentProps<typeof Ionicons>["name"] }[] = [
  { key: "system", label: "System", icon: "phone-portrait-outline" },
  { key: "light", label: "Light", icon: "sunny-outline" },
  { key: "dark", label: "Dark", icon: "moon-outline" },
];
