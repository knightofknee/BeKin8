// components/BeaconShareSheet.tsx
// "Share" for a lit beacon: get it in front of people who are NOT on BeKin yet.
//
//   Text people   a group text from the owner's own number to "text friends" picked from their
//                 contacts (kept on this device only). The composer opens filled in; they press send.
//   Copy link     just the link, for pasting anywhere else (Brian, 2026-12-06: second place,
//                 under the group text).
//   Share         the system share sheet.
//
// Both send the same thing (lib/beaconShare composeBeaconText): the sender's own words if they
// typed any, a line DESCRIBING the beacon (third person, like the push), the web line and link,
// then the app line. The sheet shows that text up front, so nobody is surprised by what goes out, and it never
// reads as if the sender wrote it. The link opens the beacon on the web (see the beacon, say
// "I'm in", chat, no account) and connects them as a friend if they install.
import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../providers/ThemeProvider";
import { useAuth } from "../providers/AuthProvider";
import {
  beaconHeadline,
  BEKIN_LINE,
  WEB_LINE,
  composeBeaconText,
  getBeaconShareUrl,
  loadTextFriends,
  pickTextFriends,
  saveTextFriends,
  shareBeaconLink,
  textBeacon,
  type ShareableBeacon,
  type TextFriend,
} from "../lib/beaconShare";
import { track } from "../lib/analytics";
import { press, selection, success, tap } from "../utils/haptics";

type Props = {
  visible: boolean;
  /** `shared` is true when the beacon actually went out (a text was sent or the link shared). */
  onClose: (shared?: boolean) => void;
  beacon: ShareableBeacon | null;
  /** Lit with nobody on BeKin to see it: say so, since sharing is the only way anyone finds out. */
  noFriendsYet?: boolean;
  /** The tour's example (no beacon is lit): the same sheet, with a sample link, that sends nothing. */
  demo?: boolean;
};

const DEMO_URL = "https://www.waldgrave.com/bekin/invite/EXAMPLE";

const canText = Platform.OS !== "web";

export default function BeaconShareSheet({ visible, onClose, beacon, noFriendsYet = false, demo = false }: Props) {
  const { colors } = useTheme();
  const { user } = useAuth();
  const insets = useSafeAreaInsets();
  const uid = user?.uid ?? null;

  const [url, setUrl] = useState<string | null>(null);
  const [urlFailed, setUrlFailed] = useState(false);
  const [friends, setFriends] = useState<TextFriend[]>([]);
  const [busy, setBusy] = useState<"text" | "link" | "pick" | null>(null);
  // The sender's own optional words: the third part of the text, under their name.
  const [note, setNote] = useState("");
  const [demoNote, setDemoNote] = useState(false);
  const [copied, setCopied] = useState(false);
  // Taken off the text list while the sheet is open: each stays as an Undo chip in its place until
  // the sheet closes (Brian, 2026-12-06). Saved lists never include them.
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());

  const loadUrl = useCallback(() => {
    if (!uid || !beacon) return;
    setUrlFailed(false);
    setUrl(null);
    getBeaconShareUrl(uid, beacon.id).then((u) => {
      setUrl(u);
      setUrlFailed(!u);
    });
  }, [uid, beacon?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!visible || !uid || !beacon) return;
    setNote("");
    setDemoNote(false);
    setCopied(false);
    setGone(new Set());
    if (demo) {
      setUrl(DEMO_URL);
      setUrlFailed(false);
      loadTextFriends(uid).then(setFriends);
      return;
    }
    track("beacon_share_open", { no_friends: noFriendsYet });
    loadUrl();
    loadTextFriends(uid).then(setFriends);
  }, [visible, uid, beacon?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = (next: TextFriend[], goneNow: ReadonlySet<string> = gone) => {
    setFriends(next);
    if (uid) void saveTextFriends(uid, next.filter((f) => !goneNow.has(f.id)));
  };
  const setGoneAndSave = (id: string, isGone: boolean) => {
    const g = new Set(gone);
    if (isGone) g.add(id); else g.delete(id);
    setGone(g);
    update(friends, g);
  };

  // Adding people: the system picker comes back after each pick until cancelled, so a whole
  // group goes in at one sitting (lib/beaconShare pickTextFriends).
  const addFromContacts = async () => {
    if (busy) return;
    tap();
    setBusy("pick");
    const before = friends.length;
    let after = before;
    const res = await pickTextFriends(friends, (next) => {
      after = next.length;
      // Picking someone I just took off brings them back as they are now.
      const picked = next[next.length - 1];
      if (picked && gone.has(picked.id)) {
        const g = new Set(gone);
        g.delete(picked.id);
        setGone(g);
        update(next, g);
      } else update(next);
    });
    setBusy(null);
    if (after > before) track("text_friend_added", { count: after - before });
    if (res === "no-phone") {
      Alert.alert("No phone number", "That contact has no phone number to text.");
    } else if (res === "denied") {
      Alert.alert("Contacts are off", "Allow contacts for BeKin in Settings to pick people to text.");
    } else if (res === "unavailable") {
      Alert.alert("Can't open contacts", "Use Share instead, and pick people in your messaging app.");
    }
  };

  const selected = friends.filter((f) => f.on && !gone.has(f.id));

  const sendText = async () => {
    if (busy || !url || !selected.length || !beacon) return;
    press();
    if (demo) return setDemoNote(true);
    setBusy("text");
    const res = await textBeacon(selected.map((f) => f.phone), composeBeaconText(beacon!, url, note));
    setBusy(null);
    if (res === "sent") {
      track("beacon_share_text", { count: selected.length });
      success();
      onClose(true);
    } else if (res === "unavailable") {
      Alert.alert("This device can't send texts", "Use Share instead and pick how to send it.");
    }
  };

  const shareLink = async () => {
    if (busy || !url || !beacon) return;
    press();
    if (demo) return setDemoNote(true);
    setBusy("link");
    const shared = await shareBeaconLink(composeBeaconText(beacon, url, note));
    setBusy(null);
    if (shared) {
      track("beacon_share_link");
      onClose(true);
    }
  };

  // Just the link. The sheet stays open (they may still text people); the button says Copied.
  const copyLink = async () => {
    if (!url) return;
    tap();
    if (demo) return setDemoNote(true);
    await Clipboard.setStringAsync(url);
    track("beacon_share_copy");
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const ready = !!url;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={() => onClose()} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
      <Pressable style={st.backdrop} onPress={() => onClose()} accessibilityLabel="Close" />
      <View style={[st.sheet, { backgroundColor: colors.card, paddingBottom: Math.max(insets.bottom, 12) + 8 }]}>
        <View style={[st.grabber, { backgroundColor: colors.border }]} />
        <View style={st.headerRow}>
          <Text style={[st.title, { color: colors.text }]}>Share your beacon</Text>
          <Pressable onPress={() => onClose()} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close">
            <Ionicons name="close" size={24} color={colors.subtle} />
          </Pressable>
        </View>
        <Text style={[st.sub, { color: colors.subtle }]}>
          {noFriendsYet
            ? "Nobody on BeKin can see it yet. Send it to the people you want there: they can RSVP and chat on a web page, no download."
            : "For people who aren't on BeKin yet. They can RSVP and chat on a web page, no download."}
        </Text>

        {/* Exactly what goes out, top to bottom: the sender's own words (if any), the beacon, the
            web line and link for people who won't download, then the app for people who want more. */}
        <View style={[st.preview, { backgroundColor: colors.inputBg, borderColor: colors.border }]}>
          <Text style={[st.previewLabel, { color: colors.subtle }]}>WHAT THEY GET</Text>
          <TextInput
            value={note}
            onChangeText={setNote}
            placeholder="Add your own words (optional)"
            placeholderTextColor={colors.subtle}
            style={[st.noteInput, { color: colors.text, borderBottomColor: colors.border }]}
            multiline
            maxLength={300}
            accessibilityLabel="Your own words, at the top of the message"
          />
          <Text style={[st.previewText, { color: colors.text }]}>
            {beacon ? beaconHeadline(beacon) : ""}
          </Text>
          <Text style={[st.previewText, { color: colors.text, marginTop: 10 }]}>{WEB_LINE}</Text>
          {urlFailed ? (
            <Pressable onPress={loadUrl} hitSlop={8}>
              <Text style={[st.previewLink, { color: colors.error }]}>Couldn&apos;t make the link. Tap to retry.</Text>
            </Pressable>
          ) : (
            <Text style={[st.previewLink, { color: colors.primary }]} numberOfLines={1}>
              {url ?? "Making the link…"}
            </Text>
          )}
          <Text style={[st.previewText, { color: colors.text, marginTop: 10 }]}>{BEKIN_LINE}</Text>
        </View>

        {canText ? (
          <>
            <ScrollView style={[st.chipsScroll, { marginTop: 14 }]} contentContainerStyle={st.chips} keyboardShouldPersistTaps="handled">
              {friends.map((f) => gone.has(f.id) ? (
                <Pressable
                  key={f.id}
                  onPress={() => { selection(); setGoneAndSave(f.id, false); }}
                  style={[st.chip, { borderColor: colors.border, borderStyle: "dashed" }]}
                  accessibilityRole="button"
                  accessibilityLabel={`Undo removing ${f.name}`}
                >
                  <Text style={[st.chipTxt, { color: colors.subtle, fontStyle: "italic" }]} numberOfLines={1}>Removed {f.name}</Text>
                  <Text style={[st.chipTxt, { color: colors.primary, fontWeight: "800" }]}>Undo</Text>
                </Pressable>
              ) : (
                <View key={f.id} style={st.chipWrap}>
                  <Pressable
                    onPress={() => { tap(); update(friends.map((x) => (x.id === f.id ? { ...x, on: !x.on } : x))); }}
                    style={[
                      st.chip,
                      { borderColor: f.on ? colors.primary : colors.border, backgroundColor: f.on ? colors.primary + "22" : "transparent" },
                    ]}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: f.on }}
                    accessibilityLabel={f.name}
                  >
                    <Ionicons name={f.on ? "checkmark-circle" : "ellipse-outline"} size={17} color={f.on ? colors.primary : colors.subtle} />
                    <Text style={[st.chipTxt, { color: colors.text }]} numberOfLines={1}>{f.name}</Text>
                  </Pressable>
                  {/* the x on the corner takes them off the list */}
                  <Pressable
                    onPress={() => { tap(); setGoneAndSave(f.id, true); }}
                    hitSlop={6}
                    style={[st.chipX, { backgroundColor: colors.card, borderColor: colors.border }]}
                    accessibilityRole="button"
                    accessibilityLabel={`Remove ${f.name} from your text list`}
                  >
                    <Ionicons name="close" size={12} color={colors.subtle} />
                  </Pressable>
                </View>
              ))}
              <Pressable
                onPress={addFromContacts}
                style={[st.chip, { borderColor: colors.border, borderStyle: "dashed" }]}
                accessibilityRole="button"
                accessibilityLabel="Add someone from your contacts"
              >
                {busy === "pick" ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : (
                  <Ionicons name="add" size={18} color={colors.primary} />
                )}
                <Text style={[st.chipTxt, { color: colors.primary }]}>Add from contacts</Text>
              </Pressable>
            </ScrollView>
            {/* The ways out, in order: a group text to the contacts picked above (off until
                someone is picked), just the link, or the whole message through the system share sheet. */}
            <Pressable
              onPress={sendText}
              disabled={!!busy || !selected.length || !ready}
              style={({ pressed }) => [
                st.primary,
                { backgroundColor: colors.primary },
                (!selected.length || !ready) && { opacity: 0.4 },
                pressed && { opacity: 0.85 },
              ]}
              accessibilityRole="button"
              accessibilityState={{ disabled: !selected.length || !ready }}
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
          </>
        ) : null}

        <Pressable
          onPress={copyLink}
          disabled={!ready}
          style={({ pressed }) => [st.secondary, { borderColor: colors.border }, !ready && { opacity: 0.45 }, pressed && { opacity: 0.8 }]}
          accessibilityRole="button"
          accessibilityLabel={copied ? "Link copied" : "Copy link"}
        >
          <Ionicons name={copied ? "checkmark" : "link-outline"} size={18} color={colors.primary} />
          <Text style={[st.secondaryTxt, { color: colors.primary }]}>{copied ? "Copied" : "Copy link"}</Text>
        </Pressable>

        <Pressable
          onPress={shareLink}
          disabled={!ready || !!busy}
          style={({ pressed }) => [
            canText ? st.secondary : st.primary,
            canText ? { borderColor: colors.border } : { backgroundColor: colors.primary },
            !ready && { opacity: 0.45 },
            pressed && { opacity: 0.8 },
          ]}
          accessibilityRole="button"
        >
          {busy === "link" ? (
            <ActivityIndicator color={canText ? colors.primary : "#fff"} />
          ) : (
            <>
              <Ionicons name="share-outline" size={18} color={canText ? colors.primary : "#fff"} />
              <Text style={canText ? [st.secondaryTxt, { color: colors.primary }] : st.primaryTxt}>Share</Text>
            </>
          )}
        </Pressable>
        {demo ? (
          <Text style={[st.fine, { color: demoNote ? colors.text : colors.subtle, textAlign: "center" }]}>
            {demoNote ? "This is an example, so nothing was sent. Light your beacon to share it for real." : "Example. Nothing is sent from here."}
          </Text>
        ) : null}
      </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const st = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)" },
  sheet: { borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: 18, paddingTop: 8 },
  grabber: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, marginBottom: 10 },
  headerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { fontSize: 20, fontWeight: "800" },
  sub: { fontSize: 14, lineHeight: 20, marginTop: 6 },
  preview: { borderWidth: 1, borderRadius: 14, padding: 12, marginTop: 14 },
  previewLabel: { fontSize: 11, fontWeight: "800", letterSpacing: 0.6, marginBottom: 6 },
  previewText: { fontSize: 15, lineHeight: 21 },
  previewLink: { fontSize: 13, marginTop: 2 },
  noteInput: { fontSize: 15, lineHeight: 21, padding: 0, paddingBottom: 10, marginBottom: 10, minHeight: 31, borderBottomWidth: StyleSheet.hairlineWidth },
  section: { fontSize: 15, fontWeight: "800", marginTop: 16, marginBottom: 8 },
  chipsScroll: { maxHeight: 148 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 10, paddingTop: 7, paddingRight: 7 },
  chipWrap: { position: "relative" },
  chipX: { position: "absolute", top: -7, right: -7, width: 20, height: 20, borderRadius: 10, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    height: 38,
    maxWidth: 220,
  },
  chipTxt: { fontSize: 14, fontWeight: "600", flexShrink: 1 },
  fine: { fontSize: 12, lineHeight: 17, marginTop: 8 },
  primary: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    borderRadius: 14,
    minHeight: 50,
    marginTop: 12,
  },
  primaryTxt: { color: "#fff", fontSize: 16, fontWeight: "800" },
  secondary: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    borderRadius: 14,
    borderWidth: 1,
    minHeight: 48,
    marginTop: 10,
  },
  secondaryTxt: { fontSize: 16, fontWeight: "700" },
});
