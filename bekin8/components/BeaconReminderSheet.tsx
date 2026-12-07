// components/BeaconReminderSheet.tsx
// The bell in the beacon chat header.
//
//   Remind me    anyone in the beacon: a push to yourself at the start, 30 minutes / 1 hour /
//                2 hours before, or a day and time you pick. One reminder per beacon; setting
//                another replaces it. Stored as BeaconReminders/{beaconId}_{uid} and sent by the
//                server (functions processBeaconReminders), so it arrives with the app closed.
//   Follow up    the owner only, once the beacon has been lit for a day: one push to the friends
//                who were told and have not answered, with an optional message, at most once
//                every 24 hours. The sheet lists exactly who gets it before anything is sent
//                (functions nudgeBeacon, dryRun).
import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { deleteDoc, doc, onSnapshot, setDoc, Timestamp } from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { auth, db } from "../firebase.config";
import { useTheme } from "../providers/ThemeProvider";
import { buildTimeHHmm } from "../lib/beaconTime";
import { ensureNotifyPermission } from "../lib/notifyPermission";
import { press, selection, success, tap } from "../utils/haptics";

type Props = {
  visible: boolean;
  onClose: () => void;
  beaconId: string;
  isOwner: boolean;
  ownerName: string;
  /** Local midnight of the beacon's day, or 0 when unknown. */
  dayMs: number;
  /** "HH:mm", or null when the beacon has no clock time (or its time is still being voted on). */
  timeHHmm: string | null;
  /** The beacon's note, for the calendar event. */
  note?: string;
};

const fmt = (ms: number) => {
  const d = new Date(ms);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  const day = sameDay ? "Today" : d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  return `${day} at ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
};

/** Live: when I am set to be reminded of this beacon (ms), or null. */
export function useMyReminder(beaconId: string | null | undefined): number | null {
  const [at, setAt] = useState<number | null>(null);
  const uid = auth.currentUser?.uid;
  useEffect(() => {
    setAt(null);
    if (!beaconId || !uid) return;
    return onSnapshot(
      doc(db, "BeaconReminders", `${beaconId}_${uid}`),
      (snap) => setAt(snap.exists() ? (snap.data() as any)?.dueAt?.toMillis?.() ?? null : null),
      () => setAt(null)
    );
  }, [beaconId, uid]);
  return at;
}

export default function BeaconReminderSheet({ visible, onClose, beaconId, isOwner, ownerName, dayMs, timeHHmm, note }: Props) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const current = useMyReminder(visible ? beaconId : null);
  const [busy, setBusy] = useState(false);

  // The beacon's start, when it has a clock time.
  const eventMs = useMemo(() => {
    const m = /^(\d{2}):(\d{2})$/.exec(timeHHmm || "");
    if (!dayMs || !m) return 0;
    const d = new Date(dayMs);
    // dayMs is the OWNER's midnight. In another time zone it is not a midnight here, and setting
    // the clock on it lands on the wrong day: count forward from the owner's midnight instead, so
    // the reminder fires at the real moment (shown in this phone's own time).
    if (d.getHours() !== 0 || d.getMinutes() !== 0) return dayMs + (Number(m[1]) * 60 + Number(m[2])) * 60_000;
    d.setHours(Number(m[1]), Number(m[2]), 0, 0);
    return d.getTime();
  }, [dayMs, timeHHmm]);

  // Add to calendar: the phone's own "new event" screen, already filled in. Nothing is saved
  // unless they press Add there, and it needs no calendar permission.
  const addToCalendar = async () => {
    if (!dayMs) return;
    tap();
    try {
      const Calendar = await import("expo-calendar");
      const start = new Date(eventMs || dayMs);
      const end = new Date(eventMs ? eventMs + 2 * 3_600_000 : dayMs + 24 * 3_600_000 - 60_000);
      await Calendar.createEventInCalendarAsync({
        title: isOwner ? "My beacon" : `${ownerName ? `${ownerName}'s` : "A friend's"} beacon`,
        startDate: start,
        endDate: end,
        allDay: !eventMs,
        notes: (note || "").trim() || undefined,
      });
    } catch {
      Alert.alert("Couldn't open your calendar", "Try again in a moment.");
    }
  };

  const quick = useMemo(() => {
    if (!eventMs) return [];
    const now = Date.now();
    return [
      { label: "When it starts", at: eventMs },
      { label: "30 minutes before", at: eventMs - 30 * 60_000 },
      { label: "1 hour before", at: eventMs - 60 * 60_000 },
      { label: "2 hours before", at: eventMs - 120 * 60_000 },
    ].filter((o) => o.at > now + 60_000);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventMs, visible]);

  // Pick-a-time composer: a day chip and a clock time.
  const days = useMemo(() => {
    const base = new Date();
    base.setHours(0, 0, 0, 0);
    return Array.from({ length: 7 }).map((_, i) => {
      const d = new Date(base);
      d.setDate(base.getDate() + i);
      return { ms: d.getTime(), label: i === 0 ? "Today" : i === 1 ? "Tomorrow" : d.toLocaleDateString(undefined, { weekday: "short" }) };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);
  const [dayIdx, setDayIdx] = useState(0);
  const [hh, setHh] = useState("");
  const [mm, setMm] = useState("");
  const [mer, setMer] = useState<"AM" | "PM">("PM");
  useEffect(() => {
    if (visible) { setHh(""); setMm(""); setDayIdx(0); setNudgeMsg(""); }
  }, [visible]);
  const customAt = useMemo(() => {
    const t = buildTimeHHmm(hh, mm, mer);
    if (!t) return 0;
    const [h, m] = t.split(":").map(Number);
    const d = new Date(days[dayIdx]?.ms ?? Date.now());
    d.setHours(h, m, 0, 0);
    return d.getTime();
  }, [hh, mm, mer, dayIdx, days]);

  const setReminder = async (at: number) => {
    const uid = auth.currentUser?.uid;
    if (!uid || busy) return;
    if (at <= Date.now() + 30_000) { Alert.alert("That time has passed", "Pick a time that is still ahead."); return; }
    press();
    setBusy(true);
    try {
      const ok = await ensureNotifyPermission("Turn on notifications so BeKin can remind you about this beacon.");
      if (!ok) return;
      await setDoc(doc(db, "BeaconReminders", `${beaconId}_${uid}`), { uid, beaconId, dueAt: Timestamp.fromMillis(at) });
      success();
      onClose();
    } catch {
      Alert.alert("Couldn't set it", "Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };
  // Remove: gone at once, no Undo (Brian, 2026-12-06): setting another is one tap away, so
  // nothing is lost.
  const clearReminder = async () => {
    const uid = auth.currentUser?.uid;
    if (!uid || busy || !current) return;
    tap();
    try {
      await deleteDoc(doc(db, "BeaconReminders", `${beaconId}_${uid}`));
    } catch {
      Alert.alert("Couldn't remove it", "Check your connection and try again.");
    }
  };

  // ---- owner's follow-up ----
  const [nudge, setNudge] = useState<{ told: boolean; availableAt: number; names: string[] } | null>(null);
  const [nudgeErr, setNudgeErr] = useState(false);
  const [nudgeMsg, setNudgeMsg] = useState("");
  const [sending, setSending] = useState(false);
  useEffect(() => {
    if (!visible || !isOwner) return;
    setNudge(null);
    setNudgeErr(false);
    httpsCallable(getFunctions(), "nudgeBeacon")({ beaconId, dryRun: true })
      .then((r) => {
        const d = r.data as any;
        setNudge({ told: !!d?.told, availableAt: Number(d?.availableAt) || 0, names: Array.isArray(d?.names) ? d.names : [] });
      })
      .catch(() => setNudgeErr(true));
  }, [visible, isOwner, beaconId]);
  const sendNudge = async () => {
    if (sending || !nudge) return;
    press();
    setSending(true);
    try {
      const r = await httpsCallable(getFunctions(), "nudgeBeacon")({ beaconId, message: nudgeMsg.trim() });
      success();
      setNudge({ ...nudge, availableAt: Number((r.data as any)?.availableAt) || Date.now() + 24 * 3_600_000 });
      setNudgeMsg("");
    } catch (e: any) {
      Alert.alert("Couldn't send it", e?.message || "Try again in a moment.");
    } finally {
      setSending(false);
    }
  };
  const canNudge = !!nudge && nudge.told && Date.now() >= nudge.availableAt && nudge.names.length > 0;

  const chip = (on: boolean) => [st.chip, { backgroundColor: on ? colors.primary : colors.inputBg, borderColor: on ? colors.primary : colors.border }];

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <Pressable style={st.backdrop} onPress={onClose} accessibilityLabel="Close" />
        <View style={[st.sheet, { backgroundColor: colors.card, paddingBottom: Math.max(insets.bottom, 12) + 8 }]}>
          <View style={st.headerRow}>
            <Text style={[st.title, { color: colors.text }]}>Remind me</Text>
            <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close">
              <Ionicons name="close" size={24} color={colors.subtle} />
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            {current ? (
              <View style={[st.current, { backgroundColor: colors.inputBg, borderColor: colors.border }]}>
                <Ionicons name="notifications" size={18} color={colors.primary} />
                <Text style={[st.currentTxt, { color: colors.text }]}>{fmt(current)}</Text>
                <Pressable onPress={clearReminder} hitSlop={8} accessibilityRole="button">
                  <Text style={[st.link, { color: colors.error }]}>Remove</Text>
                </Pressable>
              </View>
            ) : (
              <Text style={[st.sub, { color: colors.subtle }]}>
                {isOwner ? "A notification to yourself about your beacon." : `A notification to yourself about ${ownerName ? `${ownerName}'s` : "this"} beacon.`}
              </Text>
            )}

            {quick.map((o) => (
              <Pressable
                key={o.label}
                onPress={() => setReminder(o.at)}
                disabled={busy}
                style={({ pressed }) => [st.row, { borderColor: colors.border }, pressed && { opacity: 0.7 }]}
                accessibilityRole="button"
              >
                <Text style={[st.rowTxt, { color: colors.text }]}>{o.label}</Text>
                <Text style={[st.rowWhen, { color: colors.subtle }]}>{fmt(o.at)}</Text>
              </Pressable>
            ))}
            {/* Any day and time, always on show (it used to hide behind a row you had to expand). */}
            <Text style={[st.pickLabel, { color: colors.text }]}>{quick.length ? "Or pick a day and time" : "Pick a day and time"}</Text>
            {(
              <View style={st.custom}>
                <View style={st.chips}>
                  {days.map((d, i) => (
                    <Pressable key={d.ms} onPress={() => { selection(); setDayIdx(i); }} style={chip(i === dayIdx)}>
                      <Text style={[st.chipTxt, { color: i === dayIdx ? "#fff" : colors.text }]}>{d.label}</Text>
                    </Pressable>
                  ))}
                </View>
                <View style={st.timeRow}>
                  <TextInput
                    value={hh}
                    onChangeText={(s) => setHh(s.replace(/\D/g, "").slice(0, 2))}
                    keyboardType="number-pad"
                    maxLength={2}
                    placeholder="--"
                    placeholderTextColor={colors.subtle}
                    style={[st.timeInput, { backgroundColor: colors.inputBg, borderColor: colors.border, color: colors.text }]}
                    accessibilityLabel="Hour"
                  />
                  <Text style={[st.colon, { color: colors.text }]}>:</Text>
                  <TextInput
                    value={mm}
                    onChangeText={(s) => setMm(s.replace(/\D/g, "").slice(0, 2))}
                    keyboardType="number-pad"
                    maxLength={2}
                    placeholder="00"
                    placeholderTextColor={colors.subtle}
                    style={[st.timeInput, { backgroundColor: colors.inputBg, borderColor: colors.border, color: colors.text }]}
                    accessibilityLabel="Minute"
                  />
                  <Pressable onPress={() => { selection(); setMer((m) => (m === "AM" ? "PM" : "AM")); }} style={[st.merBtn, { backgroundColor: colors.inputBg, borderColor: colors.border }]} accessibilityRole="button" accessibilityLabel={`AM or PM, currently ${mer}`}>
                    <Text style={[st.chipTxt, { color: colors.text }]}>{mer}</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setReminder(customAt)}
                    disabled={!customAt || busy}
                    style={[st.setBtn, { backgroundColor: colors.primary }, (!customAt || busy) && { opacity: 0.45 }]}
                    accessibilityRole="button"
                  >
                    <Text style={st.setBtnTxt}>Set</Text>
                  </Pressable>
                </View>
              </View>
            )}

            {dayMs && Platform.OS !== "web" ? (
              <Pressable
                onPress={addToCalendar}
                style={[st.calBtn, { borderColor: colors.border, backgroundColor: colors.inputBg }]}
                accessibilityRole="button"
              >
                <Ionicons name="calendar-outline" size={18} color={colors.primary} />
                <Text style={[st.calTxt, { color: colors.primary }]}>Add to calendar</Text>
              </Pressable>
            ) : null}

            {/* Hidden once it is known there is nobody to follow up with: an explainer with no
                action under it is a dead end. */}
            {isOwner && (nudgeErr || !nudge || (nudge.told && nudge.names.length > 0)) ? (
              <View style={[st.nudge, { borderTopColor: colors.border }]}>
                <Text style={[st.title, { color: colors.text }]}>Follow up</Text>
                <Text style={[st.sub, { color: colors.subtle }]}>
                  You can send a follow-up notification to those who haven&apos;t responded. You must wait a day before alerting people again.
                </Text>
                {nudgeErr ? (
                  <Text style={[st.sub, { color: colors.subtle }]}>Couldn&apos;t check who is waiting. Close this and try again.</Text>
                ) : !nudge ? (
                  <ActivityIndicator style={{ marginTop: 12 }} />
                ) : !nudge.told || nudge.names.length === 0 ? null : Date.now() < nudge.availableAt ? (
                  <Text style={[st.names, { color: colors.text }]}>
                    {`Available ${fmt(nudge.availableAt)}, to ${nudge.names.join(", ")}.`}
                  </Text>
                ) : (
                  <>
                    <Text style={[st.names, { color: colors.text }]}>{`Goes to: ${nudge.names.join(", ")}`}</Text>
                    <TextInput
                      value={nudgeMsg}
                      onChangeText={setNudgeMsg}
                      placeholder="Add a message (optional)"
                      placeholderTextColor={colors.subtle}
                      maxLength={200}
                      multiline
                      style={[st.msgInput, { backgroundColor: colors.inputBg, borderColor: colors.border, color: colors.text }]}
                      accessibilityLabel="Message for the follow-up notification"
                    />
                    <Pressable
                      onPress={sendNudge}
                      disabled={!canNudge || sending}
                      style={[st.sendBtn, { backgroundColor: colors.primary }, (!canNudge || sending) && { opacity: 0.5 }]}
                      accessibilityRole="button"
                    >
                      {sending ? <ActivityIndicator color="#fff" /> : <Text style={st.setBtnTxt}>{`Notify ${nudge.names.length}`}</Text>}
                    </Pressable>
                  </>
                )}
              </View>
            ) : null}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const st = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)" },
  sheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingHorizontal: 18, paddingTop: 16, maxHeight: "82%" },
  headerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { fontSize: 18, fontWeight: "800" },
  sub: { fontSize: 14, lineHeight: 20, marginTop: 8 },
  current: { flexDirection: "row", alignItems: "center", gap: 10, borderWidth: 1, borderRadius: 12, padding: 12, marginTop: 12 },
  currentTxt: { flex: 1, fontSize: 15, fontWeight: "700" },
  link: { fontSize: 14, fontWeight: "700" },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 14 },
  rowTxt: { fontSize: 16, fontWeight: "600" },
  rowWhen: { fontSize: 13 },
  pickLabel: { fontSize: 15, fontWeight: '700', marginTop: 16 },
  custom: { paddingTop: 10, gap: 12 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 7 },
  chipTxt: { fontSize: 14, fontWeight: "700" },
  timeRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  timeInput: { width: 56, borderWidth: 1, borderRadius: 10, paddingVertical: 10, textAlign: "center", fontSize: 17 },
  colon: { fontSize: 18, fontWeight: "800" },
  merBtn: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 11 },
  setBtn: { marginLeft: "auto", borderRadius: 10, paddingHorizontal: 20, paddingVertical: 11 },
  calBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderWidth: 1, borderRadius: 12, paddingVertical: 12, marginTop: 16 },
  calTxt: { fontSize: 15, fontWeight: "700" },
  setBtnTxt: { color: "#fff", fontWeight: "800", fontSize: 15 },
  nudge: { marginTop: 20, paddingTop: 16, borderTopWidth: StyleSheet.hairlineWidth },
  names: { fontSize: 15, fontWeight: "600", marginTop: 6, lineHeight: 21 },
  msgInput: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, minHeight: 44, marginTop: 10 },
  sendBtn: { borderRadius: 12, paddingVertical: 13, alignItems: "center", marginTop: 10 },
  fine: { fontSize: 12, marginTop: 8 },
});
