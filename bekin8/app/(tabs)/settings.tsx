import React, { useState } from "react";
import { View, Text, StyleSheet, Pressable, ActivityIndicator, Switch, ScrollView, Share, Platform, Alert } from "react-native";
import { shareMyFriendLink } from "../../lib/shareInvite";
import { WEB_WHITE_KNOB } from "@/components/ui/webSwitch";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { auth, db } from "../../firebase.config";
import { doc, onSnapshot, setDoc, serverTimestamp } from "firebase/firestore";
import { Ionicons } from "@expo/vector-icons";
import BottomBar from "../../components/BottomBar";
import { SCREEN_PAD } from "../../components/ui/layout";
import { useAuth } from "../../providers/AuthProvider";
import { useTheme } from "../../providers/ThemeProvider";
import { ensureNotifyPermission } from "../../lib/notifyPermission";
import { useTourTarget } from "../../providers/TourProvider";
import { tap, selection } from '../../utils/haptics';
import { logout } from '../../lib/logout';
import { buildInviteUrl, prefetchMyInviteCode } from '../../lib/inviteLink';

const APP_STORE_URL = 'https://apps.apple.com/app/id6746952014';
const PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=com.waldgrave.bekin';

const colors = {
  primary: "#2F6FED",
  bg: "#F5F8FF",
  card: "#FFFFFF",
  text: "#111827",
  subtle: "#6B7280",
  border: "#E5E7EB",
  danger: "#B00020",
};

export default function SettingsScreen() {
  const { colors: tc } = useTheme();

  const shareApp = async () => {
    tap();
    const uid = auth.currentUser?.uid;
    const code = uid ? await prefetchMyInviteCode(uid) : null;
    try {
      if (code && uid && Platform.OS === "web") {
        // Browsers without a share sheet (most desktops): the link is copied, and says so. Before,
        // the share call just failed and the button looked dead.
        if ((await shareMyFriendLink(uid, code, "settings")) === "copied") Alert.alert("Link copied");
      } else if (code) {
        const url = buildInviteUrl(code);
        // iOS shares a URL as a rich link; Android ignores `url`, so the link is the message.
        await (Platform.OS === "ios" ? Share.share({ url }) : Share.share({ message: url }));
      } else {
        await Share.share({ message: `BeKin\niPhone: ${APP_STORE_URL}\nAndroid: ${PLAY_STORE_URL}` });
      }
    } catch {
      // cancelled or share sheet failed: nothing to do
    }
  };
  const insets = useSafeAreaInsets();
  const { profile, profileLoaded, updateProfile } = useAuth();
  const [commentsEnabled, setCommentsEnabled] = useState(false);
  const [commentsBusy, setCommentsBusy] = useState(false);
  // Notification toggles
  const [commentNotify, setCommentNotify] = useState(true);
  const [commentNotifyBusy, setCommentNotifyBusy] = useState(false);
  const [postCommentNotify, setPostCommentNotify] = useState(false);
  const [postCommentNotifyBusy, setPostCommentNotifyBusy] = useState(false);
  const [commentOnCommentNotify, setCommentOnCommentNotify] = useState(false);
  const [commentOnCommentNotifyBusy, setCommentOnCommentNotifyBusy] = useState(false);
  const [newPostNotify, setNewPostNotify] = useState(false);
  const [newPostNotifyBusy, setNewPostNotifyBusy] = useState(false);
  const [followNotify, setFollowNotify] = useState(false);
  const [followNotifyBusy, setFollowNotifyBusy] = useState(false);
  const [showNotifyCount, setShowNotifyCount] = useState(true);
  const [showNotifyCountBusy, setShowNotifyCountBusy] = useState(false);
  const router = useRouter();
  const commentsTarget = useTourTarget("settings-comments");
  const commentNotifyTarget = useTourTarget("settings-comment-notify");

  // Seed local state from cached profile once available
  React.useEffect(() => {
    if (profile) {
      setCommentsEnabled(profile.commentsEnabled);
    }
  }, [profileLoaded]);

  // Live listeners for notification prefs
  React.useEffect(() => {
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    // RSVP comment notify lives on users/{uid}.commentNotify
    const unsubUser = onSnapshot(doc(db, "users", uid), (snap) => {
      // On unless switched off (never set counts as on, like the server: beacon chats are group texts).
      setCommentNotify((snap.exists() ? (snap.data() as any)?.commentNotify : undefined) !== false);
    });
    // Post-comment prefs live on Profiles/{uid}
    const unsubProfile = onSnapshot(doc(db, "Profiles", uid), (snap) => {
      if (snap.exists()) {
        const d = snap.data() as any;
        setPostCommentNotify(!!d?.postCommentNotify);
        setCommentOnCommentNotify(!!d?.commentOnCommentNotify);
        setNewPostNotify(!!d?.newPostNotify);
        setFollowNotify(!!d?.followNotify);
        setShowNotifyCount(d?.showNotifyCount !== false);
      }
    });
    return () => { unsubUser(); unsubProfile(); };
  }, []);

  const handleToggleComments = async (val: boolean) => {
    selection();
    const uid = auth.currentUser?.uid;
    if (!uid || commentsBusy) return;
    setCommentsEnabled(val);
    updateProfile({ commentsEnabled: val });
    setCommentsBusy(true);
    try {
      await setDoc(doc(db, "Profiles", uid), { commentsEnabled: val, updatedAt: serverTimestamp() }, { merge: true });
    } catch {
      setCommentsEnabled(!val);
      updateProfile({ commentsEnabled: !val });
    } finally {
      setCommentsBusy(false);
    }
  };

  const handleToggleCommentNotify = async (val: boolean) => {
    selection();
    const uid = auth.currentUser?.uid;
    if (!uid || commentNotifyBusy) return;
    if (val) {
      const granted = await ensureNotifyPermission();
      if (!granted) return; // don't flip the switch if they declined
    }
    setCommentNotify(val);
    setCommentNotifyBusy(true);
    try {
      await setDoc(doc(db, "users", uid), { commentNotify: val }, { merge: true });
    } catch {
      setCommentNotify(!val);
    } finally {
      setCommentNotifyBusy(false);
    }
  };

  const handleTogglePostCommentNotify = async (val: boolean) => {
    selection();
    const uid = auth.currentUser?.uid;
    if (!uid || postCommentNotifyBusy) return;
    if (val) {
      const granted = await ensureNotifyPermission();
      if (!granted) return; // don't flip the switch if they declined
    }
    setPostCommentNotify(val);
    setPostCommentNotifyBusy(true);
    try {
      await setDoc(doc(db, "Profiles", uid), { postCommentNotify: val, updatedAt: serverTimestamp() }, { merge: true });
    } catch {
      setPostCommentNotify(!val);
    } finally {
      setPostCommentNotifyBusy(false);
    }
  };

  const handleToggleCommentOnCommentNotify = async (val: boolean) => {
    selection();
    const uid = auth.currentUser?.uid;
    if (!uid || commentOnCommentNotifyBusy) return;
    if (val) {
      const granted = await ensureNotifyPermission();
      if (!granted) return;
    }
    setCommentOnCommentNotify(val);
    setCommentOnCommentNotifyBusy(true);
    try {
      await setDoc(doc(db, "Profiles", uid), { commentOnCommentNotify: val, updatedAt: serverTimestamp() }, { merge: true });
    } catch {
      setCommentOnCommentNotify(!val);
    } finally {
      setCommentOnCommentNotifyBusy(false);
    }
  };

  const handleToggleNewPostNotify = async (val: boolean) => {
    selection();
    const uid = auth.currentUser?.uid;
    if (!uid || newPostNotifyBusy) return;
    if (val) {
      const granted = await ensureNotifyPermission();
      if (!granted) return;
    }
    setNewPostNotify(val);
    setNewPostNotifyBusy(true);
    try {
      await setDoc(doc(db, "Profiles", uid), { newPostNotify: val, updatedAt: serverTimestamp() }, { merge: true });
    } catch {
      setNewPostNotify(!val);
    } finally {
      setNewPostNotifyBusy(false);
    }
  };

  const handleToggleFollowNotify = async (val: boolean) => {
    selection();
    const uid = auth.currentUser?.uid;
    if (!uid || followNotifyBusy) return;
    if (val) {
      const granted = await ensureNotifyPermission();
      if (!granted) return;
    }
    setFollowNotify(val);
    setFollowNotifyBusy(true);
    try {
      await setDoc(doc(db, "Profiles", uid), { followNotify: val, updatedAt: serverTimestamp() }, { merge: true });
    } catch {
      setFollowNotify(!val);
    } finally {
      setFollowNotifyBusy(false);
    }
  };

  // Not a push: the unread dot on the Home bell. On unless turned off.
  const handleToggleShowNotifyCount = async (val: boolean) => {
    selection();
    const uid = auth.currentUser?.uid;
    if (!uid || showNotifyCountBusy) return;
    setShowNotifyCount(val);
    updateProfile({ showNotifyCount: val });
    setShowNotifyCountBusy(true);
    try {
      await setDoc(doc(db, "Profiles", uid), { showNotifyCount: val, updatedAt: serverTimestamp() }, { merge: true });
    } catch {
      setShowNotifyCount(!val);
      updateProfile({ showNotifyCount: !val });
    } finally {
      setShowNotifyCountBusy(false);
    }
  };

  if (!profileLoaded) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: tc.bg }}>
        <ActivityIndicator color={tc.primary} />
      </View>
    );
  }

  return (
    <>
      <SafeAreaView style={[s.safe, { backgroundColor: tc.bg }]} edges={["top", "left", "right"]}>
        {/* Header: Settings title centered, Log out on the RIGHT. Settings is a tab, so no Back;
            the empty left slot matches the right one so the title stays optically centered. */}
        <View style={[s.header, { backgroundColor: tc.card, borderBottomColor: tc.border }]}>
          <View style={s.headerSlotLeft} />
          <Text style={[s.title, { color: tc.text }]}>Settings</Text>
          <Pressable
            onPress={() => {
              tap();
              Alert.alert("Log out?", undefined, [
                { text: "Cancel", style: "cancel" },
                { text: "Log out", style: "destructive", onPress: () => { logout(); } },
              ]);
            }}
            hitSlop={8}
            style={s.headerSlotRight}
            accessibilityRole="button"
            accessibilityLabel="Log out"
          >
            <Ionicons name="log-out-outline" size={22} color={tc.danger} />
            <Text style={[s.logoutTxt, { color: tc.danger }]}>Log out</Text>
          </Pressable>
        </View>

        <ScrollView style={s.body} contentContainerStyle={s.bodyContent} keyboardShouldPersistTaps="handled" alwaysBounceVertical>
          {/* Full control group, spotlighted together by the beacon onboarding tour ("You're in
              control"): the how-we-use link + the comments toggle + all notification toggles. */}
          <View>
          {/* How we use notifications, transparency + enable entry point */}
          <Pressable
            style={[s.row, s.rowBetween, { borderBottomColor: tc.border }]}
            onPress={() => { tap(); router.push("/notifications-permission"); }}
          >
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={[s.link, { color: tc.primary }]}>How we use notifications</Text>
              <Text style={[s.subtle, { color: tc.subtle }]}>What we send, and how to turn it on</Text>
            </View>
            <Text style={[s.subtle, { color: tc.subtle }]}>›</Text>
          </Pressable>

          {/* Allow comments on my posts */}
          <View ref={commentsTarget} collapsable={false} style={[s.row, s.rowBetween, { borderBottomColor: tc.border }]}>
            <View style={{ flex: 1 }}>
              <Text style={[s.link, { color: tc.primary }]}>Allow comments on my posts</Text>
              <Text style={[s.subtle, { color: tc.subtle }]}>Let friends comment on your posts</Text>
            </View>
            <Switch
              value={commentsEnabled}
              onValueChange={handleToggleComments}
              disabled={commentsBusy}
              trackColor={{ false: tc.border, true: tc.primary }}
              thumbColor="#fff"
              {...WEB_WHITE_KNOB}
            />
          </View>

          {/* Notify: comments on RSVP'd beacons */}
          <View style={[s.row, s.rowBetween, { borderBottomColor: tc.border }]}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={[s.link, { color: tc.primary }]}>RSVP beacon comment notifications</Text>
              <Text style={[s.subtle, { color: tc.subtle }]}>Get notified when someone comments on a beacon you&apos;ve RSVP&apos;d to</Text>
            </View>
            <Switch
              value={commentNotify}
              onValueChange={handleToggleCommentNotify}
              disabled={commentNotifyBusy}
              trackColor={{ false: tc.border, true: tc.primary }}
              thumbColor="#fff"
              {...WEB_WHITE_KNOB}
            />
          </View>

          {/* Notify: comments on my own posts */}
          <View ref={commentNotifyTarget} collapsable={false} style={[s.row, s.rowBetween, { borderBottomColor: tc.border }]}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={[s.link, { color: tc.primary }]}>Post comment notifications</Text>
              <Text style={[s.subtle, { color: tc.subtle }]}>Get notified when someone comments on your post</Text>
            </View>
            <Switch
              value={postCommentNotify}
              onValueChange={handleTogglePostCommentNotify}
              disabled={postCommentNotifyBusy}
              trackColor={{ false: tc.border, true: tc.primary }}
              thumbColor="#fff"
              {...WEB_WHITE_KNOB}
            />
          </View>

          {/* Notify: new comments on posts I've commented on */}
          <View style={[s.row, s.rowBetween, { borderBottomColor: tc.border }]}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={[s.link, { color: tc.primary }]}>Comments on comments</Text>
              <Text style={[s.subtle, { color: tc.subtle }]}>Get notified when someone comments on a post you&apos;ve commented on</Text>
            </View>
            <Switch
              value={commentOnCommentNotify}
              onValueChange={handleToggleCommentOnCommentNotify}
              disabled={commentOnCommentNotifyBusy}
              trackColor={{ false: tc.border, true: tc.primary }}
              thumbColor="#fff"
              {...WEB_WHITE_KNOB}
            />
          </View>

          {/* Notify: new posts from friends with notifications on */}
          <View style={[s.row, s.rowBetween, { borderBottomColor: tc.border }]}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={[s.link, { color: tc.primary }]}>New post notifications</Text>
              <Text style={[s.subtle, { color: tc.subtle }]}>Get notified when a friend you turned notifications on for makes a post</Text>
            </View>
            <Switch
              value={newPostNotify}
              onValueChange={handleToggleNewPostNotify}
              disabled={newPostNotifyBusy}
              trackColor={{ false: tc.border, true: tc.primary }}
              thumbColor="#fff"
              {...WEB_WHITE_KNOB}
            />
          </View>

          {/* Notify: someone followed me. Only public profiles can be followed. */}
          {profile?.publicProfile ? (
            <View style={[s.row, s.rowBetween, { borderBottomColor: tc.border }]}>
              <View style={{ flex: 1, paddingRight: 12 }}>
                <Text style={[s.link, { color: tc.primary }]}>New followers</Text>
                <Text style={[s.subtle, { color: tc.subtle }]}>Get notified when someone follows you</Text>
              </View>
              <Switch
                value={followNotify}
                onValueChange={handleToggleFollowNotify}
                disabled={followNotifyBusy}
                trackColor={{ false: tc.border, true: tc.primary }}
                thumbColor="#fff"
                {...WEB_WHITE_KNOB}
              />
            </View>
          ) : null}

          {/* The unread dot on the Home bell (the bell and the list stay either way). */}
          <View style={[s.row, s.rowBetween, { borderBottomColor: tc.border }]}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={[s.link, { color: tc.primary }]}>Show notifications count</Text>
              <Text style={[s.subtle, { color: tc.subtle }]}>Show the dot on the Home bell when something is new</Text>
            </View>
            <Switch
              value={showNotifyCount}
              onValueChange={handleToggleShowNotifyCount}
              disabled={showNotifyCountBusy}
              trackColor={{ false: tc.border, true: tc.primary }}
              thumbColor="#fff"
              {...WEB_WHITE_KNOB}
            />
          </View>
          </View>

          {/* Share BeKin: shares YOUR friend link, so whoever installs through it lands on the right
              store for their phone AND is connected to you automatically. The bare link only (same
              rule as the Friends page share). No username yet = no link, so plain store links. */}
          <Pressable
            style={[s.row, s.rowBetween, { borderBottomColor: tc.border }]}
            onPress={shareApp}
            accessibilityRole="button"
          >
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={[s.link, { color: tc.primary }]}>Share BeKin</Text>
              <Text style={[s.subtle, { color: tc.subtle }]}>Friends who join through your link connect with you automatically</Text>
            </View>
            <Ionicons name="share-outline" size={20} color={tc.primary} />
          </Pressable>

          {/* Fire sounds live on the beacon page itself (the little volume button), not here. */}
        </ScrollView>

        {/* Leftover space sits BETWEEN the rows and the bottom action group, so the buttons anchor
            just above Advanced Settings at the bottom instead of dangling under the last row. On
            small screens this collapses to 0 and the rows above become scrollable. */}
        <View style={{ flex: 1 }} />

        {/* Bottom action group: Edit Profile + Advanced Settings, always visible
            above the BottomBar on every device, at every scroll position. */}
        <View style={[s.bottomGroup, { marginBottom: 64 + Math.max(insets.bottom, 8) }]}>
          {/* Edit Profile, primary action */}
          <Pressable
            style={[s.prominentBtn, { backgroundColor: tc.primary }]}
            onPress={() => { tap(); if (profile?.username) router.push(`/profile/${profile.username}`); }}
          >
            <Text style={s.prominentBtnTxt}>Edit Profile</Text>
          </Pressable>

          <Pressable
            style={({ pressed }) => [s.advancedLink, pressed && { opacity: 0.6 }]}
            onPress={() => { tap(); router.push("/advanced-settings"); }}
            hitSlop={8}
          >
            <Text style={[s.link, { color: tc.primary }]}>Advanced Settings ›</Text>
          </Pressable>
        </View>
      </SafeAreaView>
      <BottomBar />
    </>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  header: {
    height: 52,
    paddingHorizontal: 12,
    borderBottomColor: colors.border,
    borderBottomWidth: 1,
    backgroundColor: colors.card,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  back: { color: colors.primary, fontWeight: "800", fontSize: 16 },
  title: { flex: 1, color: colors.text, fontWeight: "800", fontSize: 18, textAlign: "center" },
  // Equal-width left/right slots keep the centered title optically centered. The right slot's
  // logout control (icon + label) sets the width both slots share.
  headerSlotLeft: { width: 92, alignItems: "flex-start" },
  headerSlotRight: { width: 92, flexDirection: "row", alignItems: "center", justifyContent: "flex-end" },
  logoutTxt: { color: colors.danger, fontWeight: "800", fontSize: 16, marginLeft: 4 },

  // The scroll area takes only its content's height, shrinking into a scrollable region when the
  // rows don't fit (small phones); the flexible spacer + bottom action group below it stay put.
  body: { flexGrow: 0, flexShrink: 1 },
  bodyContent: { padding: SCREEN_PAD, paddingBottom: 8 },
  row: {
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  link: { color: colors.primary, fontSize: 16, fontWeight: "700" },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  subtle: { color: colors.subtle, fontSize: 14 },
  prominentBtn: {
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: "center",
    marginBottom: 10,
  },
  prominentBtnTxt: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "800",
  },
  // Bottom action group: Edit Profile + theme toggle + the Advanced Settings link, pinned above
  // the BottomBar (marginBottom applied inline, insets-aware).
  bottomGroup: {
    paddingHorizontal: SCREEN_PAD,
    paddingTop: 8,
  },
  // Equal padding above and below the text, and the Light Mode button above contributes no
  // margin, so the link sits dead-center between that button and the BottomBar.
  advancedLink: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 18,
  },
});
