// components/tutorial/DemoChatRoom.tsx
// A fully LOCAL demo of the beacon chat, opened by tapping the example "Coffee at the park?"
// beacon card that zero-friend users see. It looks and behaves like the real ChatRoom (header
// with date + going count, RSVP / Rally chips, message bubbles, a growing composer that
// really "sends") but every message lives in component state: nothing is written anywhere and
// NO ONE is notified. The point is to let a brand-new user feel the whole loop, RSVP / Rally +
// chat, before they have a single friend. (Rally here is local too: no beacon is lit.)
import React, { useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../providers/ThemeProvider';
import { tap, press, success } from '../../utils/haptics';

export type DemoMsg = {
  id: string;
  kind: 'user' | 'system';
  /** 'You' = the person trying the demo; anything else is a sample friend. */
  author: string;
  text: string;
  time: string;
  /** System RSVP line: rallying (lit their own beacon to bring friends) vs plain going. */
  rally?: boolean;
};

const nowTime = () =>
  new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

// The seeded conversation: enough back-and-forth to show what a live beacon feels like.
const SEED: DemoMsg[] = [
  { id: 's1', kind: 'user', author: 'Alex', text: 'Coffee at the park? ☕ I brought the thermos and way too many cups', time: '10:02' },
  { id: 's2', kind: 'system', author: 'Sam', text: 'Sam is rallying', time: '10:05', rally: true },
  { id: 's3', kind: 'user', author: 'Sam', text: 'omw! grabbing croissants on the way 🥐', time: '10:06' },
  { id: 's4', kind: 'user', author: 'Alex', text: 'Legend. We are by the big oak near the north entrance', time: '10:09' },
];

/**
 * THE CHAT ITSELF: header (who, when, going count, RSVP / Rally), thread, composer. All local.
 * DemoChatRoom below shows it in a Modal; the tour (components/tutorial/TourDemos) puts it straight
 * into the step, where it fills whatever box it is given.
 */
export function DemoChatBody({
  owner = 'Alex',
  seed = SEED,
  baseGoing = 2,
  onClose,
  banner = true,
  mine: ownBeacon = false,
  replies,
}: {
  owner?: string;
  seed?: DemoMsg[];
  /** How many of the sample friends are going before the user answers. */
  baseGoing?: number;
  /** Given = a close X in the header (the Modal). */
  onClose?: () => void;
  /** The "Demo chat, nothing is sent" strip under the header. */
  banner?: boolean;
  /** The user's OWN beacon: no RSVP / Rally chips (you don't RSVP to your own). */
  mine?: boolean;
  /** Sample friends answer what the user sends, one line per message sent, in this order. */
  replies?: { author: string; text: string }[];
}) {
  const { colors: tc } = useTheme();
  const [messages, setMessages] = useState<DemoMsg[]>(seed);
  const [text, setText] = useState('');
  const [mine, setMine] = useState<'none' | 'going' | 'rallying'>('none');
  const scrollRef = useRef<ScrollView>(null);
  const idRef = useRef(0);
  const sentRef = useRef(0);
  const replyTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => replyTimers.current.forEach(clearTimeout), []);

  const scrollDown = () => requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));

  const send = () => {
    const body = text.trim();
    if (!body) return;
    press();
    idRef.current += 1;
    setMessages((prev) => [...prev, { id: `u${idRef.current}`, kind: 'user', author: 'You', text: body, time: nowTime() }]);
    setText('');
    scrollDown();
    const reply = replies?.[sentRef.current];
    sentRef.current += 1;
    if (reply) {
      replyTimers.current.push(
        setTimeout(() => {
          tap();
          idRef.current += 1;
          setMessages((prev) => [...prev, { id: `r${idRef.current}`, kind: 'user', author: reply.author, text: reply.text, time: nowTime() }]);
          scrollDown();
        }, 1300)
      );
    }
  };

  // Same three states as the real chips (components/RsvpRallyActions), all local.
  const answer = (next: 'none' | 'going' | 'rallying') => {
    setMessages((prev) => prev.filter((m) => !(m.kind === 'system' && m.author === 'You')));
    setMine(next);
    if (next === 'none') {
      tap();
      return;
    }
    success();
    idRef.current += 1;
    setMessages((prev) => [
      ...prev,
      { id: `i${idRef.current}`, kind: 'system', author: 'You', text: '', time: nowTime(), rally: next === 'rallying' },
    ]);
    scrollDown();
  };

  const going = baseGoing + (mine !== 'none' ? 1 : 0); // the sample friends, plus you

  return (
    <>
          {/* header, real-ChatRoom layout */}
          <View style={[styles.header, { borderBottomColor: tc.border, backgroundColor: tc.headerBg }]}>
            <Text style={[styles.headerTitle, { color: tc.text }]}>Beacon from {owner}</Text>
            <Text style={[styles.headerDate, { color: tc.subtle }]}>Today · 10:00</Text>
            <View style={[styles.goingChip, { backgroundColor: tc.inputBg, borderColor: tc.border }]}>
              <Text style={[styles.goingText, { color: tc.text }]}>{going} going</Text>
            </View>
            <View style={styles.imInWrap} pointerEvents="box-none">
              {ownBeacon ? null : mine === 'rallying' ? (
                <Pressable onPress={() => answer('none')} hitSlop={6} style={[styles.imInChip, styles.rallyingChip]}>
                  <Text style={[styles.imInText, styles.rallyingText]}>🔥 Rallying</Text>
                </Pressable>
              ) : (
                <>
                  <Pressable
                    onPress={() => answer(mine === 'going' ? 'none' : 'going')}
                    hitSlop={6}
                    style={[styles.imInChip, mine === 'going' ? styles.imInChipDone : { backgroundColor: tc.primary }]}
                    accessibilityRole="button"
                    accessibilityLabel={mine === 'going' ? 'Going. Tap to undo' : 'RSVP'}
                  >
                    <Text style={[styles.imInText, mine === 'going' && styles.imInTextDone]}>{mine === 'going' ? '✓ Going' : 'RSVP'}</Text>
                  </Pressable>
                  <Pressable onPress={() => answer('rallying')} hitSlop={6} style={[styles.imInChip, styles.rallyChip]}>
                    <Text style={styles.imInText}>Rally</Text>
                  </Pressable>
                </>
              )}
            </View>
            {onClose ? (
              <Pressable onPress={onClose} hitSlop={10} style={styles.closeBtn} accessibilityRole="button" accessibilityLabel="Close demo chat">
                <Ionicons name="close" size={22} color={tc.subtle} />
              </Pressable>
            ) : null}
          </View>

          {/* demo banner: honest about what this is */}
          {banner ? (
            <View style={[styles.demoBanner, { backgroundColor: tc.inputBg, borderBottomColor: tc.border }]}>
              <Text style={[styles.demoBannerText, { color: tc.subtle }]}>
                Demo chat. Try it out, nothing is sent and no one is notified.
              </Text>
            </View>
          ) : null}

          <ScrollView
            ref={scrollRef}
            style={{ flex: 1 }}
            contentContainerStyle={styles.thread}
            keyboardShouldPersistTaps="handled"
            onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}
          >
            {messages.map((m) =>
              m.kind === 'system' ? (
                <View key={m.id} style={[styles.systemRow, { backgroundColor: tc.inputBg }]}>
                  <Text style={styles.systemText}>
                    <Text>{m.rally ? '🔥 ' : '✓ '}</Text>
                    <Text style={{ color: tc.primary, fontWeight: '800' }}>{m.author === 'You' ? 'You' : m.author}</Text>
                    <Text style={{ color: tc.subtle }}>
                      {m.rally
                        ? m.author === 'You' ? ' are rallying your friends' : ' is rallying their friends'
                        : m.author === 'You' ? ' are going' : ' is going'}
                    </Text>
                  </Text>
                </View>
              ) : (
                <View key={m.id} style={[styles.msgRow, m.author === 'You' ? styles.msgRowMine : styles.msgRowTheirs]}>
                  <View style={{ maxWidth: '82%', alignItems: m.author === 'You' ? 'flex-end' : 'flex-start' }}>
                    {m.author !== 'You' && (
                      <Text style={[styles.senderName, { color: tc.subtle }]}>{m.author}</Text>
                    )}
                    <View
                      style={[
                        styles.bubble,
                        m.author === 'You'
                          ? { backgroundColor: tc.bubbleMine, borderColor: tc.bubbleMineBorder }
                          : { backgroundColor: tc.bubbleTheirs, borderColor: tc.bubbleTheirsBorder },
                      ]}
                    >
                      <Text style={[styles.msgText, { color: tc.text }]}>{m.text}</Text>
                    </View>
                    <Text style={[styles.msgTime, { color: tc.subtle }]}>{m.time}</Text>
                  </View>
                </View>
              )
            )}
          </ScrollView>

          {/* composer, real-ChatRoom look */}
          <View style={[styles.inputRow, { borderTopColor: tc.border, backgroundColor: tc.headerBg }]}>
            <View style={[styles.composerPill, { borderColor: tc.border, backgroundColor: tc.inputBg }]}>
              <TextInput
                value={text}
                onChangeText={setText}
                placeholder="Message"
                placeholderTextColor={tc.subtle}
                style={[styles.composerInput, { color: tc.text }]}
                multiline
                maxLength={500}
                onFocus={scrollDown}
                blurOnSubmit={false}
                returnKeyType="send"
                onSubmitEditing={send}
              />
            </View>
            <Pressable
              onPress={send}
              disabled={!text.trim()}
              style={[styles.sendCircle, { backgroundColor: tc.primary, opacity: text.trim() ? 1 : 0.4 }]}
              accessibilityRole="button"
              accessibilityLabel="Send demo message"
            >
              <Ionicons name="arrow-up" size={20} color="#fff" />
            </Pressable>
          </View>
    </>
  );
}

export default function DemoChatRoom({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { colors: tc } = useTheme();
  const insets = useSafeAreaInsets();
  // Fresh demo each open: the body is remounted, so its messages, draft and answer start over.
  const [run, setRun] = useState(0);
  useEffect(() => {
    if (visible) setRun((r) => r + 1);
  }, [visible]);

  return (
    // Translucent bars + "padding" on Android too: the app is edge-to-edge, so the keyboard no
    // longer resizes the window and the composer would sit under it. The insets below then mean the
    // same thing on both platforms.
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView
        style={[styles.backdrop, { backgroundColor: tc.backdrop, paddingTop: insets.top + 8 }]}
        behavior="padding"
      >
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[styles.card, { backgroundColor: tc.card, borderColor: tc.border, marginBottom: insets.bottom + 8 }]}>
          <DemoChatBody key={run} onClose={onClose} />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, paddingHorizontal: 12 },
  card: {
    flex: 1,
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  header: {
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  headerTitle: { fontSize: 15, fontWeight: '800', textAlign: 'center' },
  headerDate: { fontSize: 12, marginTop: 2, textAlign: 'center' },
  goingChip: { marginTop: 8, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999, borderWidth: 1 },
  goingText: { fontSize: 11, fontWeight: '700' },
  imInWrap: {
    position: 'absolute',
    left: '65%',
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingBottom: 10,
    gap: 6,
  },
  imInChip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, minWidth: 74, alignItems: 'center' },
  rallyChip: { backgroundColor: '#F97316' },
  rallyingChip: { backgroundColor: '#FFEDD5', borderWidth: 1, borderColor: '#FDBA74' },
  rallyingText: { color: '#9A3412' },
  imInText: { color: '#fff', fontWeight: '800', fontSize: 13 },
  imInChipDone: { backgroundColor: '#E6FCEB', borderWidth: 1, borderColor: '#A7F3D0' },
  imInTextDone: { color: '#065F46' },
  closeBtn: { position: 'absolute', top: 8, left: 8, padding: 4 },

  demoBanner: { paddingHorizontal: 12, paddingVertical: 6, borderBottomWidth: 1 },
  demoBannerText: { fontSize: 12, fontStyle: 'italic', textAlign: 'center' },

  thread: { padding: 8, gap: 6 },
  systemRow: {
    alignItems: 'center',
    paddingVertical: 4,
    marginVertical: 6,
    alignSelf: 'center',
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  systemText: { fontWeight: '600', fontSize: 12 },
  msgRow: { flexDirection: 'row', marginTop: 8 },
  msgRowMine: { justifyContent: 'flex-end' },
  msgRowTheirs: { justifyContent: 'flex-start' },
  senderName: { fontSize: 11, fontWeight: '600', marginBottom: 2, marginHorizontal: 6 },
  bubble: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 16, borderWidth: 1 },
  msgText: { fontSize: 15, lineHeight: 21 },
  msgTime: { fontSize: 10, marginTop: 3, marginHorizontal: 4 },

  inputRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    borderTopWidth: 1,
    padding: 8,
  },
  composerPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-end',
    borderWidth: 1,
    borderRadius: 20,
    paddingLeft: 14,
    paddingRight: 6,
    paddingVertical: 4,
    minHeight: 40,
  },
  composerInput: {
    flex: 1,
    fontSize: 15,
    paddingTop: Platform.OS === 'ios' ? 8 : 6,
    paddingBottom: Platform.OS === 'ios' ? 8 : 6,
    maxHeight: 120,
  },
  sendCircle: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
});
