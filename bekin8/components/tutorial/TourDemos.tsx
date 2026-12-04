// components/tutorial/TourDemos.tsx
// The WORKING demos the tour shows between its text box and its button (TourStep.demo, see
// SpotlightTour). The rule (Brian, 2026-11-30): what a step shows must look like the real app and
// must work, "it doesn't have to be the real thing, just a functional demo". So each one is built
// from the real components (the demo chat body, the availability rows and button from
// TimePollSheet, the composer field and ComplaintPanel) and fed fixed sample data.
//
// LOCAL ONLY. Nothing in this file reads or writes Firestore, calls a function, or notifies
// anyone: every tap and every typed word lives in component state and is gone when the step ends.
//
// Each demo fills the box it is given (flex: 1) and scrolls inside it when it is taller.
import React, { useMemo, useRef, useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useAuth } from "../../providers/AuthProvider";
import BeaconShareSheet from "../BeaconShareSheet";
import PulseRing from "./PulseRing";
import { isTourBeaconLit, requestTourShare } from "../../lib/tourShare";
import type { ImageSourcePropType } from "react-native";
import { useTheme } from "../../providers/ThemeProvider";
import { useTour } from "../../providers/TourProvider";
import { selection, success, tap } from "../../utils/haptics";
import { DemoChatBody, type DemoMsg } from "./DemoChatRoom";
import {
  AVAILABILITY_SUB,
  AVAILABILITY_TITLE,
  AvailabilityCta,
  TimeOptionRow,
  timePollStyles,
} from "../TimePollSheet";
import type { TimeOption, Voter } from "../../lib/timePoll";
import FloatField from "../FloatField";
import { ComplaintPanel, ComplaintSwitchRow } from "../ucs/ComplaintMode";
import { readComplaint } from "../../lib/ucs/read";
import type { ComplaintVisibility } from "../../lib/ucs/api";

// ---------- the story ----------
// One beacon, the user's own, and one cast, from the practice light to the text that goes out
// (Brian, 2026-12-03). Home's practice light is answered by the same Maya and Sam.
// The sample lines are placeholders of mine, not Brian's wording.
const STORY_NOTE = "Hang out at my place?"; // the app's own default note

const CHAT_SEED: DemoMsg[] = [
  { id: "s1", kind: "system", author: "Maya", text: "", time: "10:02" },
  { id: "s2", kind: "user", author: "Maya", text: "I'm in! What time?", time: "10:02" },
  { id: "s3", kind: "system", author: "Sam", text: "", time: "10:05" },
  { id: "s4", kind: "user", author: "Sam", text: "Same. I can bring snacks 🥨", time: "10:06" },
];
const CHAT_REPLIES = [
  { author: "Maya", text: "Perfect, see you there 🙌" },
  { author: "Sam", text: "👍" },
];

function useMyName(): string {
  const { profile } = useAuth();
  return (profile?.displayName || profile?.username || "").trim().split(/\s+/)[0] || "You";
}

/** Step 2: the chat of the beacon just lit. Two friends RSVP'd; what you send gets an answer. */
export function ChatDemo() {
  const { colors } = useTheme();
  const me = useMyName();
  return (
    <View style={[styles.fill, { backgroundColor: colors.card }]}>
      <DemoChatBody owner={me} seed={CHAT_SEED} baseGoing={2} mine replies={CHAT_REPLIES} />
    </View>
  );
}

// ---------- availability ----------

const DAY_MS = 24 * 60 * 60 * 1000;
function sampleOptions(): TimeOption[] {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  const tomorrow = d.getTime() + DAY_MS;
  return [
    { id: "a", dayMs: tomorrow, timeHHmm: "18:00" },
    { id: "b", dayMs: tomorrow, timeHHmm: "20:00" },
    { id: "c", dayMs: tomorrow + DAY_MS, timeHHmm: "19:00" },
  ];
}
const SAMPLE_VOTERS: Record<string, Voter[]> = {
  a: [{ uid: "maya", name: "Maya" }, { uid: "jordan", name: "Jordan" }],
  b: [{ uid: "maya", name: "Maya" }, { uid: "jordan", name: "Jordan" }, { uid: "sam", name: "Sam" }],
  c: [{ uid: "sam", name: "Sam" }],
};
const ME: Voter = { uid: "me", name: "You" };

/**
 * Step 3: the "When works for you?" rows. A tap marks a time and its count moves right away;
 * "Lock in my availability" turns into the green "Availability submitted".
 */
export function AvailabilityDemo() {
  const { colors } = useTheme();
  const { advanceFromStepId } = useTour();
  const options = useMemo(sampleOptions, []);
  const [picks, setPicks] = useState<Set<string>>(new Set());
  const [saved, setSaved] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<string | null>(null);

  const shown = (id: string): Voter[] => (picks.has(id) ? [...SAMPLE_VOTERS[id], ME] : SAMPLE_VOTERS[id]);
  const max = Math.max(0, ...options.map((o) => shown(o.id).length));
  const changed = saved.size !== picks.size || [...picks].some((id) => !saved.has(id));
  const submitted = !changed && saved.size > 0;

  const toggle = (id: string) => {
    selection();
    setPicks((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <ScrollView
      style={[styles.fill, { backgroundColor: colors.card }]}
      contentContainerStyle={styles.sheetPad}
      showsVerticalScrollIndicator={false}
    >
      <Text style={[timePollStyles.title, { color: colors.text }]}>{AVAILABILITY_TITLE}</Text>
      <Text style={[timePollStyles.sub, { color: colors.subtle }]}>{AVAILABILITY_SUB}</Text>
      <View style={styles.rows}>
        {options.map((o) => {
          const count = shown(o.id).length;
          return (
            <TimeOptionRow
              key={o.id}
              option={o}
              picked={picks.has(o.id)}
              count={count}
              max={max}
              leader={count > 0 && count === max}
              onToggle={() => toggle(o.id)}
              expanded={expanded === o.id}
              onExpand={() => { tap(); setExpanded((e) => (e === o.id ? null : o.id)); }}
              voters={shown(o.id)}
            />
          );
        })}
      </View>
      <AvailabilityCta
        submitted={submitted}
        changed={changed}
        onPress={() => {
          if (submitted) { tap(); advanceFromStepId("welcome-times"); return; } // in the app this closes the sheet; here it is the same as Next
          if (picks.size) success();
          else tap();
          setSaved(new Set(picks));
        }}
      />
    </ScrollView>
  );
}

// ---------- sharing ----------

const EMBER_TEXT = "#FDE7B0";
const LIT_BEACON = require("../../assets/tour/beacon_lit.jpg");

/**
 * Step 4. Top: the lit beacon with the two buttons that sit under it on Home. Share is ringed and
 * is the only thing in that part that takes a tap: with a real beacon lit it opens the real share
 * sheet (Home does it, lib/tourShare), otherwise the same sheet as an example that sends nothing.
 * Below, under "This is what web users see:", the web page the link opens, working (local only).
 */
export function ShareDemo() {
  const { colors } = useTheme();
  const me = useMyName();
  const [example, setExample] = useState(false);
  const sample = useMemo(() => ({ id: "tour-example", ownerName: me === "You" ? "" : me, startAt: new Date(), message: STORY_NOTE }), [me]);
  return (
    <ScrollView style={[styles.fill, { backgroundColor: colors.bg }]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator>
      <View style={styles.beaconChunk}>
        <Image source={LIT_BEACON} style={styles.beaconPic} resizeMode="cover" accessibilityLabel="Your lit beacon" accessibilityIgnoresInvertColors />
        <View style={styles.pillRow}>
          <View style={[styles.pill, styles.pillOff]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Ionicons name="chatbubble-ellipses-outline" size={19} color={EMBER_TEXT} />
            <Text style={styles.pillTxt}>Chat</Text>
          </View>
          <View>
            <Pressable
              onPress={() => {
                tap();
                if (isTourBeaconLit()) requestTourShare();
                else setExample(true);
              }}
              style={({ pressed }) => [styles.pill, pressed && { opacity: 0.8 }]}
              accessibilityRole="button"
              accessibilityLabel="Share your beacon"
            >
              <Ionicons name="share-outline" size={18} color={EMBER_TEXT} />
              <Text style={styles.pillTxt}>Share</Text>
            </Pressable>
            <PulseRing color={colors.primary} />
          </View>
        </View>
      </View>
      <Text style={[styles.webLabel, { color: colors.text }]}>This is what web users see:</Text>
      <GuestPageDemo owner={me === "You" ? "A friend" : me} />
      <BeaconShareSheet visible={example} demo beacon={sample} onClose={() => setExample(false)} />
    </ScrollView>
  );
}

type GuestMsg = { id: string; system?: boolean; name: string; text: string; mine?: boolean };
const GUEST_SEED: GuestMsg[] = [
  { id: "g1", system: true, name: "Maya", text: "is going" },
  { id: "g2", name: "Maya", text: CHAT_SEED[1].text },
  { id: "g3", system: true, name: "Sam", text: "is going" },
  { id: "g4", name: "Sam", text: CHAT_SEED[3].text },
];

/**
 * The web page a texted friend opens (the-waldgrave pages/bekin/invite/[code].js), rebuilt with
 * its own colors and wording so it reads as that page: a name, RSVP, the chat. All local.
 */
function GuestPageDemo({ owner }: { owner: string }) {
  const [name, setName] = useState("");
  const [imIn, setImIn] = useState(false);
  const [note, setNote] = useState("");
  const [draft, setDraft] = useState("");
  const [msgs, setMsgs] = useState<GuestMsg[]>(GUEST_SEED);
  const n = name.trim();
  const going = [owner, "Maya", "Sam", ...(imIn && n ? [n] : [])];
  const rsvp = () => {
    if (!n) return setNote("Add your name so they know who's coming.");
    setNote("");
    success();
    setImIn(true);
    setMsgs((cur) => [...cur, { id: `in${cur.length}`, system: true, name: n, text: "is going" }]);
  };
  const send = () => {
    const text = draft.trim();
    if (!text) return;
    if (!n) return setNote("Add your name above first.");
    setNote("");
    tap();
    setDraft("");
    setMsgs((cur) => [...cur, { id: `m${cur.length}`, name: n, text, mine: true }]);
  };
  return (
    <View style={web.page}>
      <View style={web.brand}>
        <Image source={require("../../assets/images/icon.png")} style={web.icon} accessibilityIgnoresInvertColors />
        <Text style={web.brandTxt}>BeKin</Text>
      </View>
      <Text style={web.h1}>🔥 {owner} lit a beacon</Text>
      <View style={web.card}>
        <Text style={web.when}>Today</Text>
        <Text style={web.msg}>{STORY_NOTE}</Text>
        <Text style={web.going}>{going.join(", ")} are going</Text>
        {imIn ? (
          <View style={web.inRow}>
            <View style={web.inBadge}><Text style={web.inBadgeTxt}>✓ Going</Text></View>
            <Pressable
              onPress={() => { tap(); setImIn(false); setMsgs((cur) => cur.filter((m) => !(m.system && m.name === n))); }}
              hitSlop={8}
              accessibilityRole="button"
            >
              <Text style={web.link}>Take it back</Text>
            </Pressable>
          </View>
        ) : (
          <View style={web.row}>
            <TextInput
              value={name}
              onChangeText={setName}
              placeholder="Your name"
              placeholderTextColor="#6b7280"
              maxLength={30}
              autoCorrect={false}
              style={web.input}
              accessibilityLabel="Your name"
            />
            <Pressable onPress={rsvp} style={({ pressed }) => [web.btn, web.fire, pressed && { opacity: 0.85 }]} accessibilityRole="button">
              <Text style={[web.btnTxt, { color: "#1c0a00" }]}>RSVP</Text>
            </Pressable>
          </View>
        )}
        {note ? <Text style={web.note}>{note}</Text> : null}
      </View>
      <View style={web.card}>
        <Text style={web.chatTitle}>Beacon chat</Text>
        <View style={web.chatList}>
          {msgs.map((m) =>
            m.system ? (
              <Text key={m.id} style={web.sys}><Text style={{ fontWeight: "800" }}>{m.name}</Text> {m.text}</Text>
            ) : (
              <View key={m.id} style={[web.bubble, m.mine && web.bubbleMine]}>
                {m.mine ? null : <Text style={web.who}>{m.name}</Text>}
                <Text style={web.bubbleTxt}>{m.text}</Text>
              </View>
            )
          )}
        </View>
        <View style={web.row}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder={n ? "Message" : "Add your name above, then message"}
            placeholderTextColor="#6b7280"
            maxLength={500}
            style={web.input}
            returnKeyType="send"
            onSubmitEditing={send}
            blurOnSubmit={false}
            accessibilityLabel="Message"
          />
          <Pressable onPress={send} disabled={!draft.trim()} style={[web.btn, !draft.trim() && { opacity: 0.5 }]} accessibilityRole="button">
            <Text style={web.btnTxt}>Send</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

// ---------- the complaint composer ----------

const SAMPLE_COMPLAINT = "Comcast gave me a 4 hour window, 8 to noon. The guy showed up at 3:40. If I get a window, he should get one too.";

/**
 * Step 6: the composer with "Post as a complaint" on. Type and the panel reads it live (Who / How
 * it is / How it should be, Rudy's line, the peppers); pick who sees it. There is no Next and no
 * submit: nothing leaves the phone.
 */
export function ComplaintDemo() {
  const { colors } = useTheme();
  const [text, setText] = useState(SAMPLE_COMPLAINT);
  const [on, setOn] = useState(true);
  const [notSure, setNotSure] = useState(false);
  const [visibility, setVisibility] = useState<ComplaintVisibility>("profile");
  const read = useMemo(() => readComplaint(text.trim().slice(0, 4000), { notSure }), [text, notSure]);
  const scrollRef = useRef<ScrollView>(null);
  return (
    <ScrollView
      ref={scrollRef}
      style={[styles.fill, { backgroundColor: colors.bg }]}
      contentContainerStyle={styles.composerPad}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      <FloatField
        label="Content"
        value={text}
        onChangeText={setText}
        multiline
        textAlignVertical="top"
        autoCorrect
        autoCapitalize="sentences"
        submitBehavior="newline"
        maxLength={4000}
        // The field is the first thing in the box: with the keyboard up the box is short, so keep
        // the field at its top where it cannot be hidden.
        onFocus={() => scrollRef.current?.scrollTo({ y: 0, animated: true })}
        themeColors={{ primary: colors.primary, subtle: colors.subtle, text: colors.text, border: colors.border, inputBg: colors.inputBg }}
      />
      <ComplaintSwitchRow on={on} onChange={setOn} />
      {on ? (
        <ComplaintPanel
          read={read}
          notSure={notSure}
          onNotSure={() => setNotSure((n) => !n)}
          visibility={visibility}
          onVisibility={setVisibility}
          reading={false}
          name={null}
        />
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  sheetPad: { paddingHorizontal: 18, paddingTop: 16, paddingBottom: 18 },
  rows: { gap: 10, paddingVertical: 12 },
  composerPad: { padding: 12, gap: 12 },
  beaconChunk: { backgroundColor: "#0b0f1a", paddingBottom: 14 },
  beaconPic: { width: "100%", height: 216 },
  pillRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, marginTop: 10 },
  // Home's chat pill and share pill (app/home.tsx chatPill / sharePill).
  pill: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    height: 46,
    paddingHorizontal: 16,
    borderRadius: 999,
    backgroundColor: "rgba(15,23,42,0.78)",
    borderWidth: 1,
    borderColor: "rgba(253,186,116,0.55)",
  },
  pillOff: { minWidth: 150, opacity: 0.45 },
  pillTxt: { color: EMBER_TEXT, fontSize: 16, fontWeight: "700" },
  webLabel: { fontSize: 15, fontWeight: "800", paddingHorizontal: 14, paddingTop: 16, paddingBottom: 10 },
});

// The invite web page's own look (its CSS, in points).
const web = StyleSheet.create({
  page: { backgroundColor: "#0f1117", paddingHorizontal: 16, paddingTop: 18, paddingBottom: 28 },
  brand: { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 16 },
  icon: { width: 34, height: 34, borderRadius: 9 },
  brandTxt: { color: "#f3f4f6", fontWeight: "800", fontSize: 17 },
  h1: { color: "#f3f4f6", fontSize: 24, lineHeight: 29, fontWeight: "800", marginBottom: 14 },
  card: { backgroundColor: "rgba(26,29,39,0.92)", borderWidth: 1, borderColor: "rgba(253,186,116,0.35)", borderRadius: 18, padding: 16, marginBottom: 12 },
  when: { color: "#fdba74", fontSize: 20, fontWeight: "800" },
  msg: { color: "#f3f4f6", fontSize: 17, lineHeight: 23, marginTop: 6 },
  going: { color: "#94a3b8", fontSize: 14, marginTop: 10, marginBottom: 12 },
  row: { flexDirection: "row", gap: 8 },
  input: { flex: 1, minWidth: 0, backgroundColor: "#232733", borderWidth: 1, borderColor: "#374151", borderRadius: 12, color: "#f3f4f6", fontSize: 16, paddingHorizontal: 14, paddingVertical: 11 },
  btn: { borderRadius: 12, paddingHorizontal: 18, justifyContent: "center", backgroundColor: "#2f6fed" },
  fire: { backgroundColor: "#fb923c" },
  btnTxt: { color: "#fff", fontSize: 16, fontWeight: "800" },
  inRow: { flexDirection: "row", alignItems: "center", gap: 14 },
  inBadge: { backgroundColor: "rgba(34,197,94,0.16)", borderRadius: 999, paddingHorizontal: 14, paddingVertical: 9 },
  inBadgeTxt: { color: "#4ade80", fontWeight: "800" },
  link: { color: "#94a3b8", fontSize: 14, textDecorationLine: "underline" },
  note: { color: "#fca5a5", fontSize: 14, marginTop: 10 },
  chatTitle: { color: "#f3f4f6", fontWeight: "800", marginBottom: 10 },
  chatList: { gap: 6, marginBottom: 12 },
  sys: { color: "#94a3b8", fontSize: 14, textAlign: "center", marginVertical: 4 },
  bubble: { alignSelf: "flex-start", maxWidth: "85%", backgroundColor: "#232733", borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8 },
  bubbleMine: { alignSelf: "flex-end", backgroundColor: "#2f6fed" },
  who: { color: "#fdba74", fontSize: 12, fontWeight: "700", marginBottom: 2 },
  bubbleTxt: { color: "#f3f4f6", fontSize: 15, lineHeight: 20 },
});
