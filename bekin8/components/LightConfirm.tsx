// components/LightConfirm.tsx
// The "light it?" confirmation (and, with `out`, the "put it out?" one), BeKin's own (it replaced the system alert). Lighting is the
// central moment of the app, and the one thing the user has to get right is WHO it goes to, so the
// recipients are the picture: one chip per person, by name. Under them, what is being sent (day,
// time, note) and the notify rules in plain words. Home builds the `LightAsk` (describeAudience).
import React, { useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../providers/ThemeProvider';
import { tap } from '../utils/haptics';

export type LightPerson = { name: string; /** Sees it in the app but gets no notification. */ muted?: boolean };

export type LightAsk = {
  title: string;
  /** "Today at 7 PM" */
  when?: string;
  /** The beacon's note, as friends will read it. */
  note?: string;
  /** Says what happens to the people below, e.g. "WILL SEE IT AND GET A NOTIFICATION". */
  peopleLabel?: string;
  people: LightPerson[];
  /** Plain sentences under the people: the rules, what to change, and where. */
  lines: string[];
  /** A test beacon: tagged as one, nobody is notified. */
  test?: boolean;
  /** Putting the beacon OUT: a doused badge with smoke rising, and "Put it out" for the yes. */
  out?: boolean;
  /** A third way out, drawn full width above Cancel / Light (e.g. "Add a friend" with nobody to tell). */
  alt?: { label: string; onPress: () => void };
};

type Props = {
  ask: LightAsk | null;
  onCancel: () => void;
  onConfirm: () => void;
  reduceMotion?: boolean;
};

const FLAME = '#FF8A1F';
const DOUSED = '#5C6F8C';
const WISPS = [-14, 2, 15]; // smoke off the doused badge: x offsets
const AVATARS = ['#E4572E', '#F2A541', '#2E86AB', '#6A4C93', '#2A9D8F', '#D1495B', '#3D7A4F', '#B5651D'];
const colorFor = (name: string) => {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return AVATARS[h % AVATARS.length];
};
/** One color per person, neighbors never alike (two friends in a row hashing to the same color read as a pair). */
const avatarColors = (names: string[]) => {
  const out: string[] = [];
  names.forEach((n, i) => {
    let c = colorFor(n);
    if (i > 0 && c === out[i - 1]) c = AVATARS[(AVATARS.indexOf(c) + 3) % AVATARS.length];
    out.push(c);
  });
  return out;
};
const MAX_STAGGER = 16; // past this the rest simply appear: a long roll call is a wait, not fanfare

export default function LightConfirm({ ask, onCancel, onConfirm, reduceMotion = false }: Props) {
  const { colors } = useTheme();
  // Kept through the fade-out, so the card does not empty while it leaves.
  const last = useRef<LightAsk | null>(null);
  if (ask) last.current = ask;
  const a = ask ?? last.current;

  const card = useRef(new Animated.Value(0)).current;
  const glow = useRef(new Animated.Value(0)).current;
  const smoke = useRef(new Animated.Value(0)).current;
  const count = a?.people.length ?? 0;
  const chips = useMemo(
    () => Array.from({ length: Math.min(count, MAX_STAGGER) }, () => new Animated.Value(0)),
    [count, !!ask] // eslint-disable-line react-hooks/exhaustive-deps
  );

  useEffect(() => {
    if (!ask) return;
    tap();
    if (reduceMotion) {
      card.setValue(1);
      chips.forEach((c) => c.setValue(1));
      return;
    }
    card.setValue(0);
    Animated.spring(card, { toValue: 1, friction: 7, tension: 90, useNativeDriver: true }).start();
    Animated.stagger(
      55,
      chips.map((c) => Animated.spring(c, { toValue: 1, friction: 6, tension: 120, useNativeDriver: true }))
    ).start();
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(glow, { toValue: 1, duration: 900, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(glow, { toValue: 0, duration: 900, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ])
    );
    loop.start();
    smoke.setValue(0);
    const rise = Animated.loop(Animated.timing(smoke, { toValue: 1, duration: 2400, easing: Easing.linear, useNativeDriver: true }));
    rise.start();
    return () => { loop.stop(); rise.stop(); };
  }, [!!ask]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!a) return null;
  const summary = [a.when, a.note].filter(Boolean) as string[];
  const tone = a.out ? DOUSED : FLAME;
  const tints = avatarColors(a.people.map((p) => p.name));

  return (
    <Modal visible={!!ask} transparent animationType="fade" onRequestClose={onCancel} statusBarTranslucent>
      <View style={st.overlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onCancel} accessibilityLabel="Cancel" />
        <Animated.View
          style={[
            st.card,
            { backgroundColor: colors.card, borderColor: colors.border },
            { opacity: card, transform: [{ scale: card.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1] }) }] },
          ]}
          accessibilityViewIsModal
        >
          <View style={st.badgeWrap}>
            <Animated.View
              style={[
                st.halo,
                { backgroundColor: tone },
                {
                  opacity: glow.interpolate({ inputRange: [0, 1], outputRange: [0.14, 0.3] }),
                  transform: [{ scale: glow.interpolate({ inputRange: [0, 1], outputRange: [1, 1.22] }) }],
                },
              ]}
            />
            {a.out && !reduceMotion
              ? WISPS.map((dx, i) => {
                  // Three puffs, a third of a cycle apart, each rising off the badge and thinning out.
                  const t = Animated.modulo(Animated.add(smoke, i / 3), 1);
                  return (
                    <Animated.View
                      key={i}
                      pointerEvents="none"
                      style={[
                        st.wisp,
                        { left: 32 + dx - 7 },
                        {
                          opacity: t.interpolate({ inputRange: [0, 0.15, 1], outputRange: [0, 0.5, 0] }),
                          transform: [
                            { translateY: t.interpolate({ inputRange: [0, 1], outputRange: [0, -46] }) },
                            { scale: t.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1.9] }) },
                          ],
                        },
                      ]}
                    />
                  );
                })
              : null}
            <View style={[st.badge, { backgroundColor: tone }]}>
              <Ionicons name={a.out ? 'water' : 'flame'} size={30} color="#fff" />
            </View>
          </View>

          {a.test ? (
            <View style={[st.testTag, { borderColor: FLAME }]}>
              <Text style={[st.testTagTxt, { color: FLAME }]}>TEST BEACON</Text>
            </View>
          ) : null}
          <Text style={[st.title, { color: colors.text }]} accessibilityRole="header">{a.title}</Text>

          {summary.length ? (
            <View style={[st.summary, { backgroundColor: colors.inputBg, borderColor: colors.border }]}>
              {a.when ? <Text style={[st.when, { color: colors.text }]}>{a.when}</Text> : null}
              {a.note ? <Text style={[st.note, { color: colors.text }]} numberOfLines={3}>{a.note}</Text> : null}
            </View>
          ) : null}

          {a.people.length ? (
            <>
              {a.peopleLabel ? <Text style={[st.label, { color: colors.subtle }]}>{a.peopleLabel}</Text> : null}
              <ScrollView style={st.peopleScroll} contentContainerStyle={st.people} bounces={false}>
                {a.people.map((p, i) => {
                  const v = chips[i];
                  const body = (
                    <View
                      style={[
                        st.chip,
                        { borderColor: colors.border, backgroundColor: colors.inputBg },
                        p.muted && { opacity: 0.55 },
                      ]}
                      accessible
                      accessibilityLabel={p.muted ? `${p.name}, no notification` : p.name}
                    >
                      <View style={[st.avatar, { backgroundColor: p.muted ? colors.subtle : tints[i] }]}>
                        <Text style={st.avatarTxt}>{(p.name.trim()[0] || '?').toUpperCase()}</Text>
                      </View>
                      <Text style={[st.chipTxt, { color: colors.text }]} numberOfLines={1}>{p.name}</Text>
                      {p.muted ? <Ionicons name="notifications-off-outline" size={14} color={colors.subtle} /> : null}
                    </View>
                  );
                  return v ? (
                    <Animated.View
                      key={`${p.name}-${i}`}
                      style={{ opacity: v, transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }] }}
                    >
                      {body}
                    </Animated.View>
                  ) : (
                    <View key={`${p.name}-${i}`}>{body}</View>
                  );
                })}
              </ScrollView>
            </>
          ) : null}

          {a.lines.map((line, i) => (
            <Text key={i} style={[st.line, { color: i === 0 && !a.people.length ? colors.text : colors.subtle }]}>{line}</Text>
          ))}

          {a.alt ? (
            <Pressable
              onPress={a.alt.onPress}
              style={({ pressed }) => [st.alt, { backgroundColor: colors.primary }, pressed && { opacity: 0.85 }]}
              accessibilityRole="button"
            >
              <Ionicons name="person-add" size={18} color="#fff" />
              <Text style={[st.btnTxt, { color: '#fff' }]}>{a.alt.label}</Text>
            </Pressable>
          ) : null}

          <View style={st.row}>
            <Pressable
              onPress={onCancel}
              style={({ pressed }) => [st.btn, st.cancel, { borderColor: colors.border }, pressed && { opacity: 0.7 }]}
              accessibilityRole="button"
            >
              <Text style={[st.btnTxt, { color: colors.text }]}>{a.out ? 'Keep it lit' : 'Cancel'}</Text>
            </Pressable>
            <Pressable
              onPress={onConfirm}
              style={({ pressed }) => [st.btn, st.light, { backgroundColor: tone }, pressed && { opacity: 0.85 }]}
              accessibilityRole="button"
            >
              <Ionicons name={a.out ? 'water' : 'flame'} size={18} color="#fff" />
              <Text style={[st.btnTxt, { color: '#fff' }]}>{a.out ? 'Put it out' : 'Light beacon'}</Text>
            </Pressable>
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', padding: 22 },
  card: { borderRadius: 24, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 20, paddingBottom: 18, paddingTop: 44 },
  badgeWrap: { position: 'absolute', top: -32, alignSelf: 'center', width: 64, height: 64, alignItems: 'center', justifyContent: 'center' },
  halo: { position: 'absolute', width: 92, height: 92, borderRadius: 46 },
  wisp: { position: 'absolute', top: -4, width: 14, height: 14, borderRadius: 7, backgroundColor: '#C9D2E0' },
  badge: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center' },
  testTag: { alignSelf: 'center', borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, marginBottom: 8 },
  testTagTxt: { fontSize: 11, fontWeight: '800', letterSpacing: 0.8 },
  title: { fontSize: 22, fontWeight: '800', textAlign: 'center' },
  summary: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, paddingVertical: 10, paddingHorizontal: 14, marginTop: 14 },
  when: { fontSize: 16, fontWeight: '800', textAlign: 'center' },
  note: { fontSize: 15, lineHeight: 21, textAlign: 'center', marginTop: 2 },
  label: { fontSize: 11, fontWeight: '800', letterSpacing: 0.6, marginTop: 16, marginBottom: 8, textAlign: 'center' },
  peopleScroll: { maxHeight: 176, flexGrow: 0 },
  people: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 7, borderWidth: StyleSheet.hairlineWidth, borderRadius: 999, paddingLeft: 4, paddingRight: 12, height: 36, maxWidth: 200 },
  avatar: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  avatarTxt: { color: '#fff', fontSize: 14, fontWeight: '800' },
  chipTxt: { fontSize: 15, fontWeight: '700', flexShrink: 1 },
  line: { fontSize: 14, lineHeight: 20, textAlign: 'center', marginTop: 12 },
  row: { flexDirection: 'row', gap: 12, marginTop: 18 },
  alt: { minHeight: 50, borderRadius: 14, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8, marginTop: 16 },
  btn: { flex: 1, minHeight: 50, borderRadius: 14, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 7 },
  cancel: { borderWidth: 1 },
  light: { flex: 1.5 },
  btnTxt: { fontSize: 16, fontWeight: '800' },
});
