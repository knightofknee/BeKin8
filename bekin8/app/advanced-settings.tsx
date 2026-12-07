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
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import { WEB_WHITE_KNOB } from "@/components/ui/webSwitch";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { goTab } from "../lib/nav";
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
    // Since per-post visibility (2026-12-03) only posts marked Public go public: say so first.
    Alert.alert(
      "Make your profile public?",
      "Anyone with a public profile can follow you and see the posts you mark Public. Your other posts and your beacons stay as they are.",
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
      Alert.alert("That didn't save", "Check your connection and try again.");
    } finally {
      setFofBusy(false);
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
          <Pressable onPress={() => (router.canGoBack() ? router.back() : goTab("/settings"))} hitSlop={8}>
            <Text style={[s.back, { color: colors.primary }]}>{`← Back`}</Text>
          </Pressable>
          <Text style={[s.title, { color: colors.text }]}>Advanced</Text>
          <View style={{ width: 72 }} />
        </View>

        {/* Android is edge-to-edge, so the keyboard doesn't resize the window: shrink the scroller
            instead, which keeps a focused field in view. */}
        <KeyboardAvoidingView style={s.body} behavior={Platform.OS === "android" ? "padding" : undefined}>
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
                Anyone with a public profile can see the posts you mark Public and follow you, and you can follow them. Adds a Search tab with posts from public profiles. Your beacons stay friends only.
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


          <Text style={[s.h2, { color: colors.text }]}>Contact</Text>
          <Pressable style={[s.row, { borderBottomColor: colors.border }]} onPress={() => Linking.openURL(FEEDBACK_URL).catch(() => {})}>
            <Text style={[s.link, { color: colors.primary }]}>Send feedback</Text>
          </Pressable>


          <Text style={[s.h2, { color: colors.text }]}>Blocked</Text>
          <Pressable style={[s.row, s.rowBetween, { borderBottomColor: colors.border }]} onPress={() => router.push("/blocked")} accessibilityRole="button">
            <Text style={[s.link, { color: colors.primary }]}>Blocked users</Text>
            <Ionicons name="chevron-forward" size={18} color={colors.subtle} />
          </Pressable>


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


          <Text style={[s.h2, { color: colors.text }]}>Danger zone</Text>
          <Pressable style={[s.button, { backgroundColor: colors.danger }]} onPress={confirmDelete} disabled={deleteBusy}>
            {deleteBusy ? <ActivityIndicator color="#fff" /> : <Text style={s.buttonText}>Delete Account</Text>}
          </Pressable>
        </ScrollView>
        </KeyboardAvoidingView>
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
  back: { fontWeight: "800", fontSize: 16, width: 72 },
  title: { fontWeight: "800", fontSize: 18, textAlign: "center" },
  body: { flex: 1 },
  // Sections are set apart by space above each heading, not by divider lines: a divider under a
  // row that already has its own bottom line drew two lines (the same look as the Settings tab).
  bodyContent: { padding: SCREEN_PAD, paddingTop: 0, paddingBottom: 120 },
  h2: { fontSize: 18, fontWeight: "800", marginTop: 28, marginBottom: 6 },
  row: { paddingVertical: 14, borderBottomWidth: 1 },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  rowSub: { fontSize: 14 },
  link: { fontSize: 16, fontWeight: "700" },
  themeRow: { flexDirection: "row", borderRadius: 12, borderWidth: 1, padding: 4, gap: 4, marginTop: 10 },
  themeSeg: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 10, borderRadius: 9 },
  themeSegTxt: { fontSize: 15, fontWeight: "700" },
  button: { padding: 14, borderRadius: 12, alignItems: "center" },
  buttonText: { color: "#fff", fontSize: 16, fontWeight: "800" },
});

const THEME_OPTIONS: { key: ThemePref; label: string; icon: React.ComponentProps<typeof Ionicons>["name"] }[] = [
  { key: "system", label: "System", icon: "phone-portrait-outline" },
  { key: "light", label: "Light", icon: "sunny-outline" },
  { key: "dark", label: "Dark", icon: "moon-outline" },
];
