// components/TimePollSheet.tsx
// The group-scheduling sheet, opened from the beacon chat's holographic button.
// This is NOT a vote (Brian): friends share their AVAILABILITY, and the owner uses it to decide.
// Only the internal names (TimePoll, TimeVotes, castTimeVote) still say otherwise.
//   Friends: tap every time that works, then "Lock in my availability". The button then turns
//     green ("Availability submitted, Done") and closes the sheet back to the chat.
//   Everyone: each option shows a bar of how many people it works for (a friend's own taps count
//     right away, before they lock in); tap the bar to see who.
//   Owner: picks the time ("Lock in"), which moves the beacon to that day + time and notifies
//   everyone who RSVP'd or shared availability (functions/src/index.ts onBeaconTimeDecided).
import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View, ActivityIndicator } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../providers/ThemeProvider';
import { selection, success, tap } from '../utils/haptics';
import { auth } from '../firebase.config';
import {
  castTimeVote,
  decideTime,
  optionDayLabel,
  optionLabel,
  optionTimeLabel,
  useTimeVotes,
  type TimeOption,
  type TimePoll,
  type Voter,
} from '../lib/timePoll';

type Props = {
  visible: boolean;
  onClose: () => void;
  beaconId: string;
  poll: TimePoll;
  isOwner: boolean;
  myName: string;
  ownerName: string;
};

const SUBMITTED_GREEN = '#16A34A';

// The bar for one option: its share of the leader, drawn at its size (no entrance, no bounce).
function VoteBar({ count, max, leader, color, track }: { count: number; max: number; leader: boolean; color: string; track: string }) {
  const share = max > 0 ? Math.max(0, Math.min(1, count / max)) : 0;
  return (
    <View style={[styles.barTrack, { backgroundColor: track }]}>
      <View style={[styles.barFill, { backgroundColor: leader ? '#F5B83D' : color, width: `${share * 100}%` }]} />
    </View>
  );
}

function VoterChips({ voters, color, bg }: { voters: Voter[]; color: string; bg: string }) {
  if (!voters.length) return <Text style={[styles.noVoters, { color }]}>No one yet. Be the first!</Text>;
  return (
    <View style={styles.voterWrap}>
      {voters.map((v) => (
        <View key={v.uid} style={[styles.voterChip, { backgroundColor: bg }]}>
          <Text style={[styles.voterTxt, { color }]} numberOfLines={1}>{v.name}</Text>
        </View>
      ))}
    </View>
  );
}

// ONE OPTION ROW, as drawn in the sheet: the tick + day + time (tappable when `onToggle` is given),
// whatever sits at its right end, and the bar with its count (tap it to see who). Presentational,
// so the tour's working demo (components/tutorial/TourDemos) draws the very same row.
export function TimeOptionRow({
  option, picked, count, max, leader, winner = false, dimmed = false, onToggle, expanded, onExpand, voters, right,
}: {
  option: TimeOption;
  picked: boolean;
  count: number;
  max: number;
  leader: boolean;
  winner?: boolean;
  dimmed?: boolean;
  /** Given = this person can mark the time; omitted = a plain label (the owner, or a decided ask). */
  onToggle?: () => void;
  expanded: boolean;
  onExpand: () => void;
  voters: Voter[];
  right?: React.ReactNode;
}) {
  const { colors } = useTheme();
  const o = option;
  return (
    <View
      style={[
        styles.row,
        { backgroundColor: colors.inputBg, borderColor: winner ? '#F5B83D' : picked ? colors.primary : colors.border },
        (winner || picked) && { borderWidth: 2 },
        dimmed && { opacity: 0.55 },
      ]}
    >
      <View style={styles.rowTop}>
        {onToggle ? (
          <Pressable
            onPress={onToggle}
            hitSlop={8}
            style={styles.labelPress}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: picked }}
            accessibilityLabel={optionLabel(o)}
          >
            <Ionicons
              name={picked ? 'checkmark-circle' : 'ellipse-outline'}
              size={26}
              color={picked ? colors.primary : colors.subtle}
            />
            <View style={{ flex: 1 }}>
              <Text style={[styles.day, { color: colors.text }]}>{optionDayLabel(o)}</Text>
              <Text style={[styles.time, { color: colors.subtle }]}>{optionTimeLabel(o)}</Text>
            </View>
          </Pressable>
        ) : (
          <View style={styles.labelPress}>
            {winner ? <Ionicons name="trophy" size={22} color="#F5B83D" /> : null}
            <View style={{ flex: 1 }}>
              <Text style={[styles.day, { color: colors.text }]}>{optionDayLabel(o)}</Text>
              <Text style={[styles.time, { color: colors.subtle }]}>{optionTimeLabel(o)}</Text>
            </View>
          </View>
        )}
        {right ?? null}
      </View>

      {/* The bar: tap it to see who's in. */}
      <Pressable
        onPress={onExpand}
        style={styles.barRow}
        accessibilityRole="button"
        accessibilityLabel={`${count} can make ${optionLabel(o)}. Tap to see who.`}
      >
        <VoteBar count={count} max={max} leader={leader || winner} color={colors.primary} track={colors.border} />
        <Text style={[styles.count, { color: colors.text }]}>{count}</Text>
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={colors.subtle} />
      </Pressable>
      {expanded && <VoterChips voters={voters} color={colors.text} bg={colors.card} />}
    </View>
  );
}

// The friend's one button: "Lock in my availability", then the green "Availability submitted".
export function AvailabilityCta({ submitted, changed, busy = false, onPress }: { submitted: boolean; changed: boolean; busy?: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={busy || (!changed && !submitted)}
      style={[styles.cta, { backgroundColor: submitted ? SUBMITTED_GREEN : changed ? colors.primary : colors.border }]}
      accessibilityRole="button"
      accessibilityLabel={submitted ? 'Availability submitted' : undefined}
    >
      {busy ? (
        <ActivityIndicator color="#fff" />
      ) : (
        <Text style={[styles.ctaTxt, !changed && !submitted && { color: colors.subtle }]}>
          {submitted ? 'Availability submitted ✓' : changed ? 'Lock in my availability' : 'Tap the times that work'}
        </Text>
      )}
    </Pressable>
  );
}

/** The friend's view of the sheet's heading and hint, for the tour demo. */
export const AVAILABILITY_TITLE = 'When works for you?';
export const AVAILABILITY_SUB = 'Tap every time that works for you. Tap a bar to see who else can make it.';

export default function TimePollSheet({ visible, onClose, beaconId, poll, isOwner, myName, ownerName }: Props) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { byOption, mine, voterCount, loaded } = useTimeVotes(visible ? beaconId : null, poll.options.map((o) => o.id));
  const [picks, setPicks] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const open = poll.status === 'open';
  const canVote = open && !isOwner;

  // Seed my picks from what I submitted each time the sheet opens (and once it loads).
  useEffect(() => {
    if (!visible) return;
    setPicks(new Set(mine ?? []));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, loaded]);

  // Who each time works for, as shown. For a friend marking times, their own row follows what is
  // tapped RIGHT NOW (before they lock in): whatever they submitted earlier is taken out and the
  // current selection put in its place, so nobody is counted twice.
  const meUid = auth.currentUser?.uid ?? null;
  const shown = useMemo(() => {
    const out: Record<string, Voter[]> = {};
    for (const o of poll.options) {
      const saved = byOption[o.id] ?? [];
      if (!canVote || !meUid) { out[o.id] = saved; continue; }
      const others = saved.filter((v) => v.uid !== meUid);
      out[o.id] = picks.has(o.id) ? [...others, { uid: meUid, name: myName || 'Someone' }] : others;
    }
    return out;
  }, [poll.options, byOption, picks, canVote, meUid, myName]);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const o of poll.options) c[o.id] = shown[o.id].length;
    return c;
  }, [poll.options, shown]);
  const max = Math.max(0, ...Object.values(counts));
  const decided = poll.options.find((o) => o.id === poll.decidedId) ?? null;
  const changed = useMemo(() => {
    const saved = new Set(mine ?? []);
    if (saved.size !== picks.size) return true;
    for (const id of picks) if (!saved.has(id)) return true;
    return false;
  }, [mine, picks]);

  const toggle = (id: string) => {
    if (!canVote) return;
    selection();
    setPicks((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const submit = async () => {
    if (busy || !changed) return;
    setBusy(true);
    try {
      await castTimeVote(beaconId, poll.options.filter((o) => picks.has(o.id)).map((o) => o.id), myName);
      if (picks.size) success();
      else tap();
    } catch {
      Alert.alert("Couldn't save your availability", 'Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  const lockIn = (o: TimeOption) => {
    Alert.alert(
      `Lock in ${optionLabel(o)}?`,
      'Everyone who RSVP’d or shared availability gets a notification, and your beacon moves to this day and time.',
      [
        { text: 'Not yet', style: 'cancel' },
        {
          text: 'Lock it in',
          onPress: async () => {
            setBusy(true);
            try {
              await decideTime(beaconId, o);
              success();
            } catch {
              Alert.alert("Couldn't lock it in", 'Check your connection and try again.');
            } finally {
              setBusy(false);
            }
          },
        },
      ]
    );
  };

  const title = !open ? "It's set!" : isOwner ? 'Pick the time' : AVAILABILITY_TITLE;
  const sub = !open
    ? decided
      ? `${ownerName || 'They'} locked in ${optionLabel(decided)}.`
      : 'The time is set.'
    : isOwner
    ? voterCount
      ? `${voterCount} ${voterCount === 1 ? 'friend has' : 'friends have'} shared availability. Tap a bar to see who, then lock one in.`
      : 'No availability yet. Friends mark the times that work; tap a bar to see who can make it.'
    : AVAILABILITY_SUB;
  // What I submitted is still exactly what is selected: the button is the way back to the chat.
  const submitted = !changed && !!mine?.length;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close" />
        <View style={[styles.sheet, { backgroundColor: colors.card, paddingBottom: insets.bottom + 16 }]}>
          <View style={[styles.grabber, { backgroundColor: colors.border }]} />
          <View style={styles.headRow}>
            <Text style={[styles.title, { color: colors.text }]}>{title}</Text>
            <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close">
              <Ionicons name="close" size={24} color={colors.subtle} />
            </Pressable>
          </View>
          <Text style={[styles.sub, { color: colors.subtle }]}>{sub}</Text>

          {!loaded ? (
            <ActivityIndicator style={{ marginVertical: 24 }} color={colors.primary} />
          ) : (
            <ScrollView style={{ maxHeight: 420 }} contentContainerStyle={{ gap: 10, paddingVertical: 12 }}>
              {poll.options.map((o) => {
                const isWinner = decided?.id === o.id;
                const count = counts[o.id] ?? 0;
                return (
                  <TimeOptionRow
                    key={o.id}
                    option={o}
                    picked={picks.has(o.id)}
                    count={count}
                    max={max}
                    leader={open && count > 0 && count === max}
                    winner={isWinner}
                    dimmed={!open && !isWinner}
                    onToggle={canVote ? () => toggle(o.id) : undefined}
                    expanded={expanded === o.id}
                    onExpand={() => { tap(); setExpanded((e) => (e === o.id ? null : o.id)); }}
                    voters={shown[o.id] ?? []}
                    right={
                      isOwner && open ? (
                        <Pressable
                          onPress={() => lockIn(o)}
                          disabled={busy}
                          style={({ pressed }) => [styles.lockBtn, { backgroundColor: colors.primary }, pressed && { opacity: 0.85 }]}
                          accessibilityRole="button"
                          accessibilityLabel={`Lock in ${optionLabel(o)}`}
                        >
                          <Text style={styles.lockTxt}>Lock in</Text>
                        </Pressable>
                      ) : isWinner ? (
                        <Text style={styles.winnerTag}>LOCKED IN</Text>
                      ) : null
                    }
                  />
                );
              })}
            </ScrollView>
          )}

          {canVote ? (
            <>
              <AvailabilityCta
                submitted={submitted}
                changed={changed}
                busy={busy}
                onPress={submitted ? () => { tap(); onClose(); } : submit}
              />
              {submitted ? (
                <Text style={[styles.foot, { color: colors.subtle, marginTop: 10 }]}>
                  {`${ownerName || 'They'} will lock in a time, and you'll get a ping.`}
                </Text>
              ) : null}
            </>
          ) : isOwner && open ? (
            <Text style={[styles.foot, { color: colors.subtle }]}>
              Locking in moves your beacon to that day and time and notifies everyone who RSVP&apos;d or shared availability.
            </Text>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.5)' },
  sheet: { borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: 18, paddingTop: 10 },
  grabber: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, marginBottom: 10 },
  headRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: 22, fontWeight: '900' },
  sub: { fontSize: 14, lineHeight: 20, marginTop: 4 },
  row: { borderWidth: 1, borderRadius: 14, padding: 12 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  labelPress: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  day: { fontSize: 16, fontWeight: '800' },
  time: { fontSize: 13.5, fontWeight: '600', marginTop: 1 },
  lockBtn: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999 },
  lockTxt: { color: '#fff', fontWeight: '800', fontSize: 14 },
  winnerTag: { color: '#F5B83D', fontWeight: '900', fontSize: 12, letterSpacing: 0.8 },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10 },
  barTrack: { flex: 1, height: 12, borderRadius: 6, overflow: 'hidden' },
  barFill: { height: 12, borderRadius: 6 },
  count: { fontSize: 15, fontWeight: '900', minWidth: 18, textAlign: 'right' },
  voterWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  voterChip: { borderRadius: 999, paddingVertical: 5, paddingHorizontal: 10, maxWidth: 160 },
  voterTxt: { fontSize: 13, fontWeight: '700' },
  noVoters: { fontSize: 13, marginTop: 8, fontStyle: 'italic' },
  cta: { borderRadius: 14, paddingVertical: 15, alignItems: 'center', marginTop: 4 },
  ctaTxt: { color: '#fff', fontSize: 16, fontWeight: '900' },
  foot: { fontSize: 13, lineHeight: 18, textAlign: 'center', marginTop: 4 },
});

/** The sheet's own styles, for the tour demo's heading (title, sub, foot). */
export const timePollStyles = styles;
