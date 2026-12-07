// components/PostComments.tsx
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getMillis } from '../lib/millis';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  ActionSheetIOS,
  NativeSyntheticEvent,
  NativeScrollEvent,
  Keyboard,
  Animated,
  Easing,
  KeyboardAvoidingView,
} from 'react-native';
import { auth, db } from '../firebase.config';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
} from 'firebase/firestore';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../providers/ThemeProvider';
import { useOnline } from '../providers/NetworkProvider';
import { tap, press, warning } from '../utils/haptics';
import UndoRow from './UndoRow';
import { quoteOf, schedulePending, undoPending, usePendingUndo, useUndoOwner } from '../lib/pendingUndo';
import LinkifiedText from './LinkifiedText';
import LinkPreview from './LinkPreview';
import PostList from './PostList';
import { commentLabel, longWhen } from '../lib/postFormat';
import { commentsOnFor } from '../lib/postCommentsSwitch';
import { MaterialCommunityIcons } from '@expo/vector-icons';

type Post = {
  id: string;
  authorUid: string;
  authorUsername: string;
  title?: string;
  content: string;
  createdAt: Date;
  url?: string;
  commentsEnabled?: boolean;
  takeSuggestions?: boolean;
};

type Comment = {
  id: string;
  text: string;
  createdAt: Date;
  authorUid: string;
  authorName?: string;
  deleted?: boolean;
};

type Props = {
  post: Post;
  onClose: () => void;
  /** What the screen opens on: the post by itself, with a button to its comments (a tap on the
   *  post, the default), or straight on the comments (a tap on its comment count). A
   *  targetCommentId always opens the comments. */
  openOn?: 'post' | 'comments';
  /** Opens the author's profile from the header. Left out where there is no profile to open. */
  onOpenProfile?: () => void;
  targetCommentId?: string;
};


async function resolveMyName(uid: string): Promise<string> {
  try {
    const profSnap = await getDoc(doc(db, 'Profiles', uid));
    const prof: any = profSnap.exists() ? profSnap.data() : {};
    const display = typeof prof.displayName === 'string' ? prof.displayName.trim() : '';
    if (display) return display;
    const unameProfile = typeof prof.username === 'string' ? prof.username.trim() : '';
    if (unameProfile) return unameProfile;
    // No users/{uid} fallback: that owner-only doc isn't readable for other people once the friend
    // graph is locked (names live on the world-readable Profiles doc, read above).
    if (auth.currentUser?.uid === uid) {
      const authName = (auth.currentUser.displayName || '').trim();
      if (authName) return authName;
      const emailPrefix = (auth.currentUser.email || '').split('@')[0] || '';
      if (emailPrefix) return emailPrefix;
    }
  } catch {}
  return 'Me';
}

// Same cap as the beacon chat composer: the two surfaces should feel like one product.
const COMMENT_MAX = 500;

// The composer owns its own text state so typing never re-renders the whole comments panel
// (per-keystroke re-renders of the full thread read as input lag on device), and it persists the
// draft per post+user so backgrounding the app never loses a half-typed comment.
type CommentComposerProps = {
  draftKey: string;
  sending: boolean;
  /** Resolves false when the comment did not go through, so the composer can give the words back. */
  onSend: (body: string) => Promise<boolean>;
  onFocusScroll: () => void;
  composerFocusedRef: React.MutableRefObject<boolean>;
};

const CommentComposer = React.memo(function CommentComposer({
  draftKey, sending, onSend, onFocusScroll, composerFocusedRef,
}: CommentComposerProps) {
  const { colors: tc } = useTheme();
  const [text, setText] = useState('');
  const [composerContentH, setComposerContentH] = useState(0);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let alive = true;
    AsyncStorage.getItem(draftKey)
      .then((v) => { if (alive && v) setText(v); })
      .catch(() => {});
    return () => { alive = false; };
  }, [draftKey]);

  const persistDraft = (t: string) => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      (t.trim() ? AsyncStorage.setItem(draftKey, t) : AsyncStorage.removeItem(draftKey)).catch(() => {});
    }, 350);
  };
  useEffect(() => () => { if (saveTimer.current) clearTimeout(saveTimer.current); }, []);

  const canSend = text.trim().length > 0 && !sending;
  const send = () => {
    if (!canSend) return;
    const body = text.trim();
    setText('');
    setComposerContentH(0);
    if (saveTimer.current) clearTimeout(saveTimer.current);
    AsyncStorage.removeItem(draftKey).catch(() => {});
    void onSend(body).then((ok) => { if (!ok) setText((cur) => cur || body); });
  };

  const remaining = COMMENT_MAX - text.length;
  const composerH = Math.max(40, Math.min(120, Math.ceil(composerContentH)));

  return (
    <View style={[styles.inputRow, { borderTopColor: tc.border, backgroundColor: tc.headerBg }]}>
      <View style={styles.inputWrap}>
        <TextInput
          value={text}
          onChangeText={(t) => {
            // Buzz once when the cap is first hit (maxLength already blocks further input).
            if (t.length >= COMMENT_MAX && text.length < COMMENT_MAX) warning();
            setText(t);
            persistDraft(t);
          }}
          placeholder="Add a comment…"
          placeholderTextColor={tc.subtle}
          style={[
            styles.input,
            { borderColor: tc.border, backgroundColor: tc.inputBg, color: tc.text, height: composerH },
          ]}
          multiline
          maxLength={COMMENT_MAX}
          onContentSizeChange={(e) => setComposerContentH(e.nativeEvent.contentSize.height)}
          blurOnSubmit={false}
          returnKeyType="send"
          onSubmitEditing={send}
          onFocus={() => {
            composerFocusedRef.current = true;
            onFocusScroll();
          }}
          onBlur={() => { composerFocusedRef.current = false; }}
        />
        {remaining <= 40 && (
          <Text
            style={[
              styles.charCount,
              { color: remaining <= 0 ? tc.danger : remaining <= 20 ? '#D97706' : tc.subtle },
            ]}
          >
            {remaining}
          </Text>
        )}
      </View>
      <Pressable
        onPress={send}
        disabled={!canSend}
        style={[styles.sendBtn, { opacity: canSend ? 1 : 0.5, backgroundColor: tc.primary }]}
      >
        {sending ? <ActivityIndicator color="#fff" /> : <Text style={styles.sendTxt}>Send</Text>}
      </Pressable>
    </View>
  );
});

export default function PostComments({ post, onClose, targetCommentId, onOpenProfile, openOn = 'post' }: Props) {
  const { colors: tc } = useTheme();
  const undoOwner = useUndoOwner();
  const pendingUndo = usePendingUndo();
  const online = useOnline();
  const insets = useSafeAreaInsets();
  const me = auth.currentUser;
  const [loading, setLoading] = useState(true);
  const [comments, setComments] = useState<Comment[]>([]);
  const [sending, setSending] = useState(false);
  // Track keyboard visibility so the card's bottom margin can collapse while typing (the composer
  // then sits flush above the keyboard instead of leaving a see-through band, like the beacon chat).
  const [kbVisible, setKbVisible] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setKbVisible(true));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKbVisible(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  const [menuFor, setMenuFor] = useState<Comment | null>(null);
  const [postAuthorName, setPostAuthorName] = useState<string>(post.authorUsername);
  const [postAuthorColor, setPostAuthorColor] = useState<string>('#2F6FED');
  const [authorCommentsEnabled, setAuthorCommentsEnabled] = useState<boolean | null>(null);
  // Whether I may comment at all: the author, or someone in the post's audience (the same test the
  // comment rule makes). A public post opened from Search can be read by people who can't comment;
  // they get a line saying so instead of a box that refuses them after they type. Unknown (null):
  // no composer yet, so it never appears and then vanishes.
  const [canComment, setCanComment] = useState<boolean | null>(null);
  useEffect(() => {
    const uid = me?.uid;
    if (!uid) { setCanComment(false); return; }
    if (post.authorUid && post.authorUid === uid) { setCanComment(true); return; }
    let alive = true;
    getDoc(doc(db, 'Posts', post.id))
      .then((snap) => {
        if (!alive) return;
        const d = snap.data() as any;
        const inList = (k: string) => Array.isArray(d?.[k]) && d[k].includes(uid);
        if (!d) { setCanComment(false); return; }
        if (d.author === uid || inList('audienceUids') || inList('profileAudienceUids')) { setCanComment(true); return; }
        // Followers are in no audience list: on a public post the comment rule lets them in by
        // their Follows doc (followsPublicAuthor in firestore.rules), so check the same thing.
        if (d.public !== true || !d.author) { setCanComment(false); return; }
        return getDoc(doc(db, 'Follows', `${uid}_${d.author}`)).then((f) => { if (alive) setCanComment(f.exists()); });
      })
      .catch(() => { if (alive) setCanComment(true); }); // unknown: let the write decide
    return () => { alive = false; };
  }, [post.id, post.authorUid, me?.uid]);
  const [blockedUids, setBlockedUids] = useState<Set<string>>(new Set());

  // ── viewer's block list, so blocked users' comments stay hidden here too ─────
  useEffect(() => {
    const myUid = me?.uid;
    if (!myUid) return;
    return onSnapshot(collection(db, 'users', myUid, 'blocks'), (snap) => {
      const s = new Set<string>();
      snap.forEach((d) => s.add(d.id));
      setBlockedUids(s);
    }, () => {});
  }, [me?.uid]);

  useEffect(() => {
    let alive = true;
    // Guard: a missing authorUid (e.g. a deep-link fallback that couldn't resolve the
    // author) would make doc(db,'Profiles','') throw. Skip the reads and treat comments
    // as enabled by default so the thread still opens.
    if (!post.authorUid) {
      setAuthorCommentsEnabled(true);
      return () => { alive = false; };
    }
    // resolveMyName falls back to "Me" when the profile can't be read; for someone else's post
    // keep the name the post already carries instead.
    resolveMyName(post.authorUid).then((n) => {
      if (alive && (n !== 'Me' || post.authorUid === auth.currentUser?.uid)) setPostAuthorName(n);
    }).catch(() => {});
    // Fetch the post author's global comments setting + profile color from their Profile
    getDoc(doc(db, 'Profiles', post.authorUid)).then((snap) => {
      if (!alive) return;
      if (snap.exists()) {
        const data = snap.data() as any;
        setAuthorCommentsEnabled(data.commentsEnabled === true);
        // Fall back to legacy `avatarColor` for older accounts.
        const color = data.profileColor || data.avatarColor;
        if (color) setPostAuthorColor(color);
      } else {
        setAuthorCommentsEnabled(false);
      }
    }).catch(() => { if (alive) setAuthorCommentsEnabled(false); });
    return () => { alive = false; };
  }, [post.authorUid]);

  const listRef = useRef<FlatList<Comment>>(null);
  const postScrollRef = useRef<ScrollView>(null);
  const composerFocusedRef = useRef(false);
  const didInitialScrollRef = useRef(false);
  // 'post' shows only the post; its Comments button (or a comment to jump to) switches to the thread.
  const [view, setView] = useState<'post' | 'comments'>(targetCommentId ? 'comments' : openOn);
  useEffect(() => { if (targetCommentId) setView('comments'); }, [targetCommentId]);
  // Post <-> thread is one card changing shape, not two screens: the card grows from the centered
  // post up to the full thread while the post folds to its first lines under the header and the
  // thread fades in below it. `fold` runs 0 (the post alone) to 1 (the thread). At rest the card is
  // laid out naturally; only while `morph` is on are its top and height driven from what was
  // measured at rest.
  const fold = useRef(new Animated.Value(targetCommentId || openOn === 'comments' ? 1 : 0)).current;
  const [morph, setMorph] = useState(false);
  const [restKey, setRestKey] = useState(0);
  const geo = useRef({ outerH: 0, cardY: 0, cardH: 0, postH: 0, foldH: 0 });
  const switchView = useCallback((next: 'post' | 'comments') => {
    Keyboard.dismiss();
    const to = next === 'comments' ? 1 : 0;
    const g = geo.current;
    if (!g.outerH || !g.cardH || !g.postH || !g.foldH) { fold.setValue(to); setView(next); return; }
    setMorph(true);
    setView(next);
    Animated.timing(fold, { toValue: to, duration: 360, easing: Easing.inOut(Easing.cubic), useNativeDriver: false })
      .start(() => {
        setMorph(false);
        // A fresh card at rest: on the new architecture the height/marginTop the morph animated
        // onto the view stay applied after the style drops them, which left the card fixed-height
        // so the keyboard covered the composer (seen on Android 2026-12-04). Remounting clears it.
        setRestKey((k) => k + 1);
        if (next === 'comments') setTimeout(() => listRef.current?.scrollToEnd({ animated: false }), 50);
      });
  }, [fold]);
  useEffect(() => { if (targetCommentId) fold.setValue(1); }, [targetCommentId, fold]);
  const pendingScrollRef = useRef(false);
  const lastScrolledTargetRef = useRef<string | undefined>(undefined);

  // Tapping the composer scrolls to the newest comment, but onFocus fires BEFORE the keyboard
  // opens and the card shrinks, so that first scroll lands short. Snap again once the keyboard is
  // fully up (same fix as the beacon chat). Focus-guarded so other keyboards can't yank the list.
  useEffect(() => {
    const sub = Keyboard.addListener('keyboardDidShow', () => {
      if (!composerFocusedRef.current) return;
      requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated: false }));
    });
    return () => sub.remove();
  }, []);

  const [showScrollTop, setShowScrollTop] = useState(false);
  const [contentHeight, setContentHeight] = useState(0);
  const [listHeight, setListHeight] = useState(0);

  useEffect(() => {
    const col = collection(db, 'Posts', post.id, 'comments');
    const qy = query(col, orderBy('createdAt', 'asc'), limit(300));
    const unsub = onSnapshot(qy, (snap) => {
      const arr: Comment[] = [];
      snap.forEach((d) => {
        const data: any = d.data();
        arr.push({
          id: d.id,
          text: String(data?.text || ''),
          authorUid: String(data?.authorUid || ''),
          authorName: String(data?.authorName || ''),
          createdAt: new Date(getMillis(data?.createdAt) || 0),
          deleted: data?.deleted === true,
        });
      });
      setComments(arr);
      setLoading(false);
    }, () => setLoading(false));
    return () => unsub();
  }, [post.id]);

  // Hide comments from users the viewer has blocked (their own deleted comments still show).
  const visibleComments = useMemo(
    () => (blockedUids.size ? comments.filter((c) => !blockedUids.has(c.authorUid)) : comments),
    [comments, blockedUids]
  );

  // Initial scroll on load (to targetCommentId or end), and re-scroll if a follow-up
  // notification changes targetCommentId while the modal is already open.
  useEffect(() => {
    if (view !== 'comments' || visibleComments.length === 0) return;

    if (!didInitialScrollRef.current) {
      const targetIdx = targetCommentId
        ? visibleComments.findIndex((c) => c.id === targetCommentId)
        : -1;
      requestAnimationFrame(() => {
        if (targetIdx >= 0) {
          listRef.current?.scrollToIndex({ index: targetIdx, animated: false, viewPosition: 0.3 });
          lastScrolledTargetRef.current = targetCommentId;
        } else {
          listRef.current?.scrollToEnd({ animated: false });
        }
        didInitialScrollRef.current = true;
      });
      return;
    }

    if (targetCommentId && targetCommentId !== lastScrolledTargetRef.current) {
      const idx = visibleComments.findIndex((c) => c.id === targetCommentId);
      if (idx >= 0) {
        requestAnimationFrame(() => {
          listRef.current?.scrollToIndex({ index: idx, animated: true, viewPosition: 0.3 });
          lastScrolledTargetRef.current = targetCommentId;
        });
        return;
      }
    }

    if (pendingScrollRef.current) {
      requestAnimationFrame(() => {
        listRef.current?.scrollToEnd({ animated: true });
        pendingScrollRef.current = false;
      });
    }
  }, [visibleComments, targetCommentId, view]);

  const onContentSizeChange = (_w: number, h: number) => {
    setContentHeight(h);
    if (h <= listHeight + 1) setShowScrollTop(false);
  };
  const onListScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const y = e.nativeEvent.contentOffset.y;
    setShowScrollTop(contentHeight > listHeight + 1 && y > 8);
  };
  const scrollToTop = () => { tap(); listRef.current?.scrollToOffset({ offset: 0, animated: true }); };

  const handleSendBody = useCallback((body: string) => {
    press();
    const meNow = auth.currentUser;
    if (!meNow) return Promise.resolve(false);
    return (async () => {
      try {
        setSending(true);
        const authorName = await resolveMyName(meNow.uid);
        await addDoc(collection(db, 'Posts', post.id, 'comments'), {
          text: body,
          authorUid: meNow.uid,
          authorName,
          createdAt: serverTimestamp(),
          deleted: false,
        });
        pendingScrollRef.current = true;
        return true;
      } catch (e: any) {
        // A public post is readable by anyone public, but only the author's friends and followers
        // are in its audience, and the audience is who may comment.
        if (e?.code === 'permission-denied') Alert.alert("Can't comment yet", 'Only friends and followers can comment on this post.');
        else Alert.alert('Comment failed', e?.message ?? 'Could not send your comment. Please try again.');
        return false;
      } finally {
        setSending(false);
      }
    })();
  }, [post.id]);

  const focusScroll = useCallback(() => {
    listRef.current?.scrollToEnd({ animated: true });
  }, []);

  const doReport = (comment: Comment) => {
    setMenuFor(null);
    Alert.alert('Report comment?', 'Are you sure you want to report this comment?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Report', style: 'destructive',
        onPress: async () => {
          warning();
          if (!me) return;
          try {
            await addDoc(collection(db, 'Reports'), {
              targetType: 'comment',
              targetId: comment.id,
              targetOwnerUid: comment.authorUid,
              targetOwnerName: comment.authorName || null,
              postId: post.id,
              reporterUid: me.uid,
              createdAt: serverTimestamp(),
              status: 'open',
              snippet: String(comment.text || '').slice(0, 300),
            });
            Alert.alert('Thanks', 'We received your report.');
          } catch (e: any) {
            Alert.alert('Report failed', e?.message ?? 'Try again.');
          }
        },
      },
    ]);
  };

  const doDelete = (comment: Comment) => {
    setMenuFor(null);
    // Asks, then the comment turns into an Undo row and is only deleted when this closes
    // (lib/pendingUndo; Brian 2026-12-06: deletes of my own writing confirm AND undo).
    Alert.alert('Delete comment?', undefined, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive',
        onPress: () => {
          warning();
          const postId = post.id;
          schedulePending(`comment:${postId}/${comment.id}`, {
            label: `Deleted ${quoteOf(comment.text, 'comment')}`,
            owner: undoOwner,
            failTitle: 'Delete failed',
            commit: async () => {
              await deleteDoc(doc(db, 'Posts', postId, 'comments', comment.id));
            },
          });
        },
      },
    ]);
  };

  const requestMenu = (comment: Comment) => {
    if (!me || comment.deleted) return;
    const isMine = comment.authorUid === me.uid;
    if (Platform.OS === 'ios' && ActionSheetIOS) {
      // Never "Report" on my own comment: Delete is the only thing to do with it.
      const options = isMine ? ['Cancel'] : ['Cancel', 'Report'];
      const actions: (() => void)[] = isMine ? [() => {}] : [() => {}, () => doReport(comment)];
      let destructiveButtonIndex: number | undefined;
      if (isMine) {
        options.push('Delete comment');
        actions.push(() => doDelete(comment));
        destructiveButtonIndex = options.length - 1;
      }
      ActionSheetIOS.showActionSheetWithOptions(
        { title: 'Options', options, cancelButtonIndex: 0, destructiveButtonIndex },
        (idx) => actions[idx]?.()
      );
    } else {
      setMenuFor(comment);
    }
  };

  // Keyboard handling is owned by the parent modal wrapper via KeyboardAvoidingView
  // (see app/feed.tsx and app/profile/[username].tsx where this modal is rendered).
  // Translating the panel here pushed the header off-screen, instead, the parent
  // shrinks the card from the bottom so the header stays pinned and the composer
  // sits just above the keyboard.

  // Comments are on only if: per-post flag is enabled AND author's global setting allows comments
  // authorCommentsEnabled=null means still loading, show composer optimistically if per-post is enabled
  const commentsOn = commentsOnFor(post.commentsEnabled, authorCommentsEnabled ?? true);

  // commentsOn / thread pieces, defined once and placed in the card below.
  const thread = commentsOn ? (
          <>
            <View
              style={styles.listArea}
              onLayout={(e) => setListHeight(e.nativeEvent.layout.height)}
            >
              {(
                <>
                  {showScrollTop && (
                    <Pressable
                      onPress={scrollToTop}
                      hitSlop={10}
                      style={({ pressed }) => [styles.scrollTopBtn, pressed && { opacity: 0.85 }]}
                    >
                      <Text style={styles.scrollTopIcon}>↑</Text>
                    </Pressable>
                  )}
                  <FlatList
                    ref={listRef}
                    data={loading ? [] : visibleComments}
                    ListEmptyComponent={loading ? (
                      <View style={styles.loading}><ActivityIndicator /></View>
                    ) : (
                      <View style={styles.emptyWrap}>
                        <Text style={[styles.emptyText, { color: tc.subtle }]}>
                          {online ? "No comments yet." : "Can't load comments. No internet connection."}
                        </Text>
                      </View>
                    )}
                    keyExtractor={(c) => c.id}
                    style={{ flex: 1 }}
                    contentContainerStyle={{ padding: 12, gap: 8, paddingBottom: 8 }}
                    keyboardShouldPersistTaps="handled"
                    scrollEventThrottle={32}
                    onScroll={onListScroll}
                    onContentSizeChange={onContentSizeChange}
                    onLayout={(e) => setListHeight(e.nativeEvent.layout.height)}
                    onScrollToIndexFailed={(info) => {
                      const offset = info.averageItemLength * info.index;
                      listRef.current?.scrollToOffset({ offset, animated: false });
                      setTimeout(() => {
                        listRef.current?.scrollToIndex({ index: info.index, animated: false, viewPosition: 0.3 });
                      }, 100);
                    }}
                    extraData={pendingUndo}
                    renderItem={({ item }) => {
                      const held = pendingUndo.get(`comment:${post.id}/${item.id}`);
                      if (held) {
                        return (
                          <UndoRow
                            label={held.label}
                            onUndo={() => undoPending(`comment:${post.id}/${item.id}`)}
                            style={{ paddingHorizontal: 4 }}
                          />
                        );
                      }
                      const mine = item.authorUid === me?.uid;
                      const deleted = item.deleted === true;
                      return (
                        <View style={[styles.msgRow, mine ? styles.msgRowMine : styles.msgRowTheirs]}>
                          {!mine && (
                            <Pressable
                              onPress={() => requestMenu(item)}
                              hitSlop={8}
                              style={[styles.dotsOutside, { marginRight: 6 }]}
                              accessibilityRole="button"
                              accessibilityLabel="Comment options"
                              accessibilityHint="Report this comment"
                            >
                              <Text style={[styles.dots, { color: tc.subtle }]}>⋯</Text>
                            </Pressable>
                          )}
                          <View style={[styles.bubble, mine ? [styles.bubbleMine, { backgroundColor: tc.bubbleMine, borderColor: tc.bubbleMineBorder }] : [styles.bubbleTheirs, { backgroundColor: tc.bubbleTheirs, borderColor: tc.bubbleTheirsBorder }], deleted && styles.bubbleDeleted]}>
                            <Text style={[styles.msgMeta, { color: tc.subtle }, deleted && styles.deletedMeta]} numberOfLines={1}>
                              {deleted ? 'Deleted' : (item.authorName || (mine ? 'You' : 'Friend'))}
                              {!deleted && (() => {
                                const d = item.createdAt;
                                const now = new Date();
                                const isToday = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
                                const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                                return ' · ' + (isToday ? time : d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' · ' + time);
                              })()}
                            </Text>
                            {deleted ? (
                              <Text selectable style={[styles.msgText, { color: tc.text }, styles.deletedText]}>
                                [deleted]
                              </Text>
                            ) : (
                              <LinkifiedText
                                text={item.text}
                                style={[styles.msgText, { color: tc.text }]}
                                linkColor={tc.linkText ?? '#2F6FED'}
                              />
                            )}
                          </View>
                          {mine && !deleted && (
                            <Pressable
                              onPress={() => requestMenu(item)}
                              hitSlop={8}
                              style={[styles.dotsOutside, { marginLeft: 6 }]}
                              accessibilityRole="button"
                              accessibilityLabel="Comment options"
                              accessibilityHint="Delete or report this comment"
                            >
                              <Text style={[styles.dots, { color: tc.subtle }]}>⋯</Text>
                            </Pressable>
                          )}
                        </View>
                      );
                    }}
                  />
                </>
              )}
              {/* Keyboard-dismiss, floating over the list's bottom-right just above the composer.
                  Replaces the iOS InputAccessoryView Done bar, which renders blank on the new
                  architecture; this also gives Android a dismiss affordance. */}
              {kbVisible && (
                <Pressable
                  onPress={() => { tap(); Keyboard.dismiss(); }}
                  hitSlop={12}
                  style={styles.kbDismissBtn}
                  accessibilityRole="button"
                  accessibilityLabel="Dismiss keyboard"
                >
                  <MaterialCommunityIcons name="keyboard-close-outline" size={26} color={tc.subtle} />
                </Pressable>
              )}
            </View>

            {/* Composer: memoized child with its own text state (typing never re-renders the
                thread) + per-post draft persistence, beacon-chat parity throughout. */}
            {canComment ? (
              <CommentComposer
                draftKey={`@bekin_comment_draft_${me?.uid ?? 'anon'}:${post.id}`}
                sending={sending}
                onSend={handleSendBody}
                onFocusScroll={focusScroll}
                composerFocusedRef={composerFocusedRef}
              />
            ) : canComment === false ? (
              <Text style={[styles.commentsOffText, styles.commentsOffLine, { color: tc.subtle, padding: 12 }]}>
                Only {postAuthorName ? `${postAuthorName}'s` : "the author's"} friends and followers can comment.
              </Text>
            ) : null}
          </>
  ) : (
    /* Comments are off, hide thread, show banner only */
    <ScrollView contentContainerStyle={{ padding: 12 }}>
      <Text style={[styles.commentsOffText, styles.commentsOffLine, { color: tc.subtle }]}>Comments are turned off</Text>
    </ScrollView>
  );

  const atPost = view === 'post' && !morph;
  const atThread = view === 'comments' && !morph;
  const padTop = insets.top + 8;
  const padBottom = insets.bottom + 8;
  const g = geo.current;
  const lerp = (from: number, to: number) => fold.interpolate({ inputRange: [0, 1], outputRange: [from, to] });
  const fullOpacity = fold.interpolate({ inputRange: [0, 0.45], outputRange: [1, 0], extrapolate: 'clamp' });
  const foldedOpacity = fold.interpolate({ inputRange: [0.4, 0.9], outputRange: [0, 1], extrapolate: 'clamp' });
  const threadOpacity = fold.interpolate({ inputRange: [0.35, 1], outputRange: [0, 1], extrapolate: 'clamp' });
  const rowOpacity = fold.interpolate({ inputRange: [0, 0.3], outputRange: [1, 0], extrapolate: 'clamp' });

  return (
    <>
      {/* Full-screen backdrop, tap outside card to close */}
      <Pressable style={[StyleSheet.absoluteFill, styles.backdrop, { backgroundColor: tc.backdrop }]} onPress={onClose} />

      {/* The card. Alone with the post it is as tall as the post and centered. With the thread it
          fills the screen (beacon-chat parity), and the KeyboardAvoidingView shrinks it from the
          bottom when the composer is focused, so the header stays pinned and the composer sits
          flush on the keyboard. */}
      <KeyboardAvoidingView
        style={[styles.cardOuter, { paddingTop: padTop }, atPost && { justifyContent: 'center', paddingBottom: padBottom }]}
        behavior="padding"
        pointerEvents="box-none"
        onLayout={(e) => { if (!kbVisible) geo.current.outerH = e.nativeEvent.layout.height; }}
      >
        <Animated.View
          key={restKey}
          onLayout={(e) => { if (atPost) { geo.current.cardY = e.nativeEvent.layout.y; geo.current.cardH = e.nativeEvent.layout.height; } }}
          style={[
            styles.card,
            { backgroundColor: tc.card, borderColor: tc.border, marginBottom: kbVisible ? 0 : padBottom },
            atPost && { flex: 0, flexShrink: 1, marginBottom: 0 },
            morph && { flex: 0, marginBottom: 0, marginTop: lerp(g.cardY - padTop, 0), height: lerp(g.cardH, g.outerH - padTop - padBottom) },
          ]}
        >
        {/* Header */}
        <View style={[styles.header, { borderBottomColor: tc.border, backgroundColor: tc.headerBg }]}>
          <Pressable
            style={styles.headerLeft}
            onPress={onOpenProfile ? () => { tap(); onOpenProfile(); } : undefined}
            disabled={!onOpenProfile}
            accessibilityRole={onOpenProfile ? 'button' : undefined}
            accessibilityLabel={onOpenProfile ? `Open ${postAuthorName}'s profile` : undefined}
          >
            <View style={[styles.avatar, { backgroundColor: postAuthorColor }]}>
              <Text style={styles.avatarTxt}>{(postAuthorName?.[0] || 'F').toUpperCase()}</Text>
            </View>
            <View>
              <Text style={[styles.headerAuthor, { color: onOpenProfile ? tc.linkText : tc.text }]} numberOfLines={1}>{postAuthorName}</Text>
              <Text style={[styles.headerWhen, { color: tc.subtle }]} accessibilityLabel={post.createdAt.toLocaleString()}>{longWhen(post.createdAt)}</Text>
            </View>
          </Pressable>
          <Pressable
            hitSlop={12}
            onPress={() => { tap(); onClose(); }}
            style={styles.closeBtn}
            accessibilityRole="button"
            accessibilityLabel="Close comments"
          >
            <Text style={[styles.closeIcon, { color: tc.subtle }]}>✕</Text>
          </Pressable>
        </View>

        {/* The post. Whole when it is alone (a long one scrolls); folded to its first lines above
            the thread, where tapping it unfolds it again. Both are here during the change, one
            fading into the other while the space between them closes. */}
        <Animated.View style={[styles.postArea, atPost && { flexShrink: 1 }, morph && { height: lerp(g.postH, g.foldH) }, !atPost && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: tc.border }]}>
          {!atThread ? (
            <Animated.View style={[atPost ? { flexShrink: 1 } : styles.postLayer, { opacity: fullOpacity }]} pointerEvents={atPost ? 'auto' : 'none'}>
              <ScrollView
                ref={postScrollRef}
                style={styles.postScroll}
                contentContainerStyle={styles.postBody}
                bounces={false}
                onLayout={(e) => { if (atPost) geo.current.postH = e.nativeEvent.layout.height; }}
              >
                {post.title ? <Text selectable style={[styles.postBodyTitle, { color: tc.text }]}>{post.title}</Text> : null}
                {post.url ? <LinkPreview url={post.url} /> : null}
                {post.content ? <LinkifiedText text={post.content} style={[styles.postBodyText, { color: tc.text }]} linkColor={tc.linkText} /> : null}
                <PostList url={post.url} authorUid={post.authorUid} postId={post.id} takeSuggestions={post.takeSuggestions} onCollapse={() => postScrollRef.current?.scrollTo({ y: 0, animated: true })} />
              </ScrollView>
            </Animated.View>
          ) : null}
          <Animated.View
            style={[!atThread && styles.postLayer, { opacity: foldedOpacity }]}
            pointerEvents={atThread ? 'auto' : 'none'}
            onLayout={(e) => { geo.current.foldH = e.nativeEvent.layout.height; }}
          >
            <Pressable style={styles.postBodyFolded} onPress={() => { tap(); switchView('post'); }} accessibilityLabel="Show the whole post">
              {post.title ? <Text numberOfLines={1} style={[styles.postFoldedTitle, { color: tc.text }]}>{post.title}</Text> : null}
              {post.content ? <LinkifiedText text={post.content} selectable={false} numberOfLines={3} style={[styles.postFoldedText, { color: tc.text }]} linkColor={tc.linkText} /> : null}
            </Pressable>
          </Animated.View>
        </Animated.View>

        {/* Under the post alone: the way into its comments */}
        {!atThread && commentsOn ? (
          <Animated.View style={[{ opacity: rowOpacity }, morph && { height: lerp(50, 0), overflow: 'hidden' }]} pointerEvents={atPost ? 'auto' : 'none'}>
            <Pressable
              onPress={() => { tap(); switchView('comments'); }}
              style={({ pressed }) => [styles.commentsBtn, { borderTopColor: tc.border }, pressed && { opacity: 0.7 }]}
              accessibilityRole="button"
            >
              <MaterialCommunityIcons name="comment-outline" size={18} color={tc.linkText} />
              <Text style={[styles.commentsBtnTxt, { color: tc.linkText }]}>{loading ? 'Comments' : commentLabel(visibleComments.length)}</Text>
            </Pressable>
          </Animated.View>
        ) : null}

        {/* The thread (or the comments-off line) */}
        {!atPost ? (
          <Animated.View style={{ flex: 1, opacity: threadOpacity }} pointerEvents={atThread ? 'auto' : 'none'}>
            {thread}
          </Animated.View>
        ) : null}
        </Animated.View>{/* end card */}
      </KeyboardAvoidingView>{/* end cardOuter */}

      {/* Android menu sheet */}
      {menuFor && Platform.OS !== 'ios' && (
        <Pressable style={[styles.menuBackdrop, { backgroundColor: tc.backdrop }]} onPress={() => setMenuFor(null)}>
          <View style={[styles.menuSheet, { backgroundColor: tc.card }]}>
            {menuFor && me && menuFor.authorUid !== me.uid && (
              <Pressable style={styles.menuItem} onPress={() => { if (menuFor) doReport(menuFor); }}>
                <Text style={[styles.menuText, { color: tc.text }]}>Report</Text>
              </Pressable>
            )}
            {menuFor && me && menuFor.authorUid === me.uid && (
              <>
                <Pressable style={styles.menuItem} onPress={() => { if (menuFor) doDelete(menuFor); }}>
                  <Text style={[styles.menuText, styles.menuTextDestructive, { color: tc.danger }]}>Delete comment</Text>
                </Pressable>
              </>
            )}
            <View style={[styles.menuDivider, { backgroundColor: tc.border }]} />
            <Pressable style={styles.menuItem} onPress={() => setMenuFor(null)}>
              <Text style={[styles.menuText, { color: tc.text }]}>Cancel</Text>
            </Pressable>
          </View>
        </Pressable>
      )}

    </>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    backgroundColor: 'rgba(0,0,0,0.28)',
  },
  cardOuter: {
    position: 'absolute',
    top: 0, left: 0, right: 0, bottom: 0,
    paddingHorizontal: 12,
  },
  card: {
    backgroundColor: '#fff',
    borderRadius: 16,
    overflow: 'hidden',
    // Full height between the safe-area paddings: the thread gets the whole screen (beacon-chat
    // parity), and flex lets the KeyboardAvoidingView shrink it from the bottom while typing.
    flex: 1,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 6,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
    backgroundColor: '#F8FAFF',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
  },
  headerLeft: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, marginRight: 8 },
  avatar: {
    width: 34, height: 34, borderRadius: 17,
    backgroundColor: '#2F6FED', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
  },
  avatarTxt: { color: '#fff', fontWeight: '800', fontSize: 14 },
  headerAuthor: { fontWeight: '800', color: '#0B1426', fontSize: 14 },
  headerWhen: { fontSize: 12, marginTop: 1 },
  closeBtn: { paddingHorizontal: 4 },
  closeIcon: { fontSize: 18, color: '#64748B' },

  postScroll: { flexGrow: 0, flexShrink: 1 },
  postArea: { overflow: 'hidden' },
  postLayer: { position: 'absolute', top: 0, left: 0, right: 0 },
  postBody: { paddingHorizontal: 20, paddingTop: 20, paddingBottom: 22 },
  postBodyFolded: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 12 },
  postFoldedTitle: { fontSize: 16, lineHeight: 22, fontWeight: '800', marginBottom: 2 },
  postFoldedText: { fontSize: 14, lineHeight: 20 },
  postBodyTitle: { fontSize: 24, lineHeight: 30, fontWeight: '800', marginBottom: 12 },
  postBodyText: { fontSize: 18, lineHeight: 28 },
  commentsBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, height: 50, borderTopWidth: StyleSheet.hairlineWidth },
  commentsBtnTxt: { fontSize: 16, fontWeight: '800' },
  commentsOffLine: { textAlign: 'center', paddingVertical: 20 },
  listArea: { flex: 1, position: 'relative' },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 32 },
  emptyWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 32 },
  emptyText: { color: '#9CA3AF', fontSize: 14 },

  scrollTopBtn: {
    position: 'absolute', top: 8, alignSelf: 'center', zIndex: 5,
    backgroundColor: 'rgba(15,23,42,0.65)', borderRadius: 14,
    paddingHorizontal: 10, paddingVertical: 4,
  },
  scrollTopIcon: { color: '#fff', fontWeight: '800', fontSize: 14 },

  msgRow: { flexDirection: 'row', alignItems: 'flex-start' },
  msgRowMine: { justifyContent: 'flex-end' },
  msgRowTheirs: { justifyContent: 'flex-start' },

  dotsOutside: {
    width: 28, height: 28, borderRadius: 14,
    alignItems: 'center', justifyContent: 'center',
  },
  dots: { fontSize: 16, color: '#64748B' },

  bubble: {
    maxWidth: '78%', paddingHorizontal: 14, paddingVertical: 10,
    borderRadius: 16, borderWidth: 1,
  },
  bubbleMine: { backgroundColor: '#EEF2FF', borderColor: '#D4DEFF' },
  bubbleTheirs: { backgroundColor: '#FFFFFF', borderColor: '#E5E7EB' },
  bubbleDeleted: { backgroundColor: '#F9FAFB', borderColor: '#F1F5F9' },

  msgMeta: { fontSize: 11, color: '#94A3B8', marginBottom: 3, fontWeight: '500' },
  deletedMeta: { color: '#CBD5E1' },
  msgText: { color: '#0B1426', fontSize: 15, lineHeight: 21 },
  deletedText: { color: '#94A3B8', fontStyle: 'italic' },

  inputRow: {
    flexDirection: 'row', gap: 8, alignItems: 'flex-end',
    borderTopWidth: 1, borderTopColor: '#E5E7EB',
    padding: 10, backgroundColor: '#FAFBFF',
  },
  inputWrap: { flex: 1, position: 'relative' },
  input: {
    borderWidth: 1, borderColor: '#E5E7EB', borderRadius: 12,
    paddingHorizontal: 12, paddingVertical: 10,
    textAlignVertical: 'top', color: '#0B1426',
    backgroundColor: '#FFFFFF', fontSize: 15,
  },
  charCount: {
    position: 'absolute', right: 10, bottom: 8,
    fontSize: 11, fontWeight: '700',
  },
  sendBtn: {
    backgroundColor: '#2F6FED', paddingHorizontal: 16, paddingVertical: 10,
    borderRadius: 12, alignItems: 'center', justifyContent: 'center',
  },
  sendTxt: { color: '#fff', fontWeight: '800', fontSize: 15 },

  commentsOffWrap: {
    flex: 1, alignItems: 'center', justifyContent: 'center',
    paddingVertical: 32, gap: 10,
  },
  commentsOffIcon: { fontSize: 36 },
  commentsOffText: { color: '#9CA3AF', fontSize: 15, fontStyle: 'italic' },

  menuBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.28)', justifyContent: 'flex-end',
  },
  menuSheet: {
    backgroundColor: '#fff', paddingVertical: 4,
    borderTopLeftRadius: 14, borderTopRightRadius: 14,
  },
  menuItem: { paddingVertical: 14, paddingHorizontal: 16 },
  menuText: { fontSize: 16, color: '#0B1426', textAlign: 'center' },
  menuTextDestructive: { color: '#DC2626', fontWeight: '700' },
  menuDivider: { height: 1, backgroundColor: '#E5E7EB' },

  kbDismissBtn: { position: 'absolute', right: 12, bottom: 8, zIndex: 5 },
});
