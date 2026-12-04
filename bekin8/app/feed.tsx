// app/feed.tsx
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  View,
  Text,
  FlatList,
  ActivityIndicator,
  StyleSheet,
  Pressable,
  Modal,
  Alert,
  Animated,
  TextInput,
  RefreshControl,
  KeyboardAvoidingView,
  Keyboard,
  Platform,
  ScrollView,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { auth, db } from '../firebase.config';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  addDoc,
  setDoc,
  deleteDoc,
  updateDoc,
  serverTimestamp,
  startAfter,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { useLocalSearchParams, useRouter } from 'expo-router';
import BottomBar from '../components/BottomBar';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { sharePostLink } from '../lib/outsideLinks';
import { CLAMP_LINES, commentLabel, isLong, shortWhen } from '../lib/postFormat';
import { SCREEN_PAD } from '../components/ui/layout';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import PostComments from '../components/PostComments';
import { useAuth } from '../providers/AuthProvider';
import { useTheme } from '../providers/ThemeProvider';
import { useOnline } from '../providers/NetworkProvider';
import LinkPreview from '../components/LinkPreview';
import LinkifiedText from '../components/LinkifiedText';
import { tap, press, warning, selection } from '../utils/haptics';

const PAGE_SIZE = 10; // posts per page

interface Post {
  id: string;
  authorUid: string;
  authorUsername: string;
  authorUsernameSlug: string; // raw username for profile route
  content: string;
  title?: string;
  createdAt: Date;
  url?: string;
  commentsEnabled?: boolean;
  authorCommentsEnabled?: boolean;
  /** Posted as a complaint (app/create-post.tsx complaint mode); spice = its 1-4 peppers. */
  complaint?: boolean;
  spice?: number;
  /** A complaint its author kept out of friends' feeds (it still shows on their profile). */
  feedHidden?: boolean;
  /** Server-stamped: the author's profile is public, so this post has an outside link to share. */
  isPublic?: boolean;
  /** Live comments (server-kept). Shown in Search, which can sort on it. */
  commentCount?: number;
  // cursor support, raw timestamp for pagination
  _timestamp: number;
}

const prefKey = () => `feed_showMine:${auth.currentUser?.uid ?? 'anon'}`;

// Author label + commentsEnabled cache, hoisted to module scope so a remount
// (navigating away and back) reuses resolved Profiles instead of re-reading them.
const moduleAuthorCache: Record<string, { label: string; username: string; commentsEnabled: boolean }> = {};

// Search only: authors who have blocked ME (uid -> true/false). A public post is readable by anyone
// public, so hiding a blocker's posts from the person they blocked has to happen here. The block
// doc is readable by the blocked person by id (see the blocks rule).
const moduleBlockedBy: Record<string, boolean> = {};
async function resolveBlockedBy(uids: string[]): Promise<void> {
  const me = auth.currentUser?.uid;
  if (!me) return;
  await Promise.allSettled(
    uids.filter((u) => u && u !== me && moduleBlockedBy[u] === undefined).map(async (u) => {
      try { moduleBlockedBy[u] = (await getDoc(doc(db, 'users', u, 'blocks', me))).exists(); }
      catch { moduleBlockedBy[u] = false; }
    })
  );
}

// Firestore 'in' queries cap at 30 values (raised from 10 in June 2023 with OR-query GA),
// chunk author uids into groups of 30. Fewer chunks => fewer parallel getDocs per feed page.
const IN_QUERY_MAX = 30;
function chunkAuthors<T>(arr: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += IN_QUERY_MAX) out.push(arr.slice(i, i + IN_QUERY_MAX));
  return out;
}

// ── Skeleton loader ────────────────────────────────────────────────────────
function SkeletonBlock({ width, height, style, color, shimmer }: { width: number | string; height: number; style?: any; color?: string; shimmer?: string }) {
  const anim = useRef(new Animated.Value(0.3)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(anim, { toValue: 1, duration: 800, useNativeDriver: true }),
        Animated.timing(anim, { toValue: 0.3, duration: 800, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, []);
  return (
    <Animated.View
      style={[{ width, height, borderRadius: 6, backgroundColor: shimmer || color || '#E5E7EB', opacity: anim }, style]}
    />
  );
}

function SkeletonCard({ cardBg, cardBorder, shimmer }: { cardBg?: string; cardBorder?: string; shimmer?: string } = {}) {
  return (
    <View style={[skeletonStyles.card, cardBg ? { backgroundColor: cardBg } : undefined, cardBorder ? { borderColor: cardBorder } : undefined]}>
      <SkeletonBlock width={100} height={14} shimmer={shimmer} />
      <SkeletonBlock width="80%" height={18} style={{ marginTop: 10 }} shimmer={shimmer} />
      <SkeletonBlock width="100%" height={14} style={{ marginTop: 8 }} shimmer={shimmer} />
      <SkeletonBlock width="60%" height={14} style={{ marginTop: 6 }} shimmer={shimmer} />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 12 }}>
        <SkeletonBlock width={120} height={14} shimmer={shimmer} />
        <SkeletonBlock width={80} height={14} shimmer={shimmer} />
      </View>
    </View>
  );
}

const skeletonStyles = StyleSheet.create({
  card: {
    marginBottom: 16,
    padding: 16,
    backgroundColor: '#f9f9f9',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#eee',
  },
});

function toDate(rawTs: any): Date {
  if (!rawTs) return new Date();
  if (typeof rawTs?.toDate === 'function') return rawTs.toDate();
  if (rawTs instanceof Date) return rawTs;
  if (typeof rawTs === 'number') return new Date(rawTs);
  return new Date();
}

function toTimestamp(rawTs: any): number {
  if (typeof rawTs === 'number') return rawTs;
  if (typeof rawTs?.toDate === 'function') return rawTs.toDate().getTime();
  if (rawTs instanceof Date) return rawTs.getTime();
  return 0;
}

/** 'friends' is the Feed tab. 'public' is the Search tab: posts from public profiles, sortable. */
type FeedMode = 'friends' | 'public';
type PublicSort = 'new' | 'top' | 'old';
const PUBLIC_SORTS: { key: PublicSort; label: string }[] = [
  { key: 'new', label: 'Newest' },
  { key: 'top', label: 'Most comments' },
  { key: 'old', label: 'Oldest' },
];

import { useIsFocused } from '@react-navigation/native';
import IntroCard, { FEED_PAGES } from '../components/tutorial/IntroCard';
import { getSeen, setSeen } from '../lib/tutorialFlags';
import { useTour } from '../providers/TourProvider';

export default function Feed() {
  return <FeedScreen mode="friends" />;
}

export function FeedScreen({ mode }: { mode: FeedMode }) {
  const isPublic = mode === 'public';
  const [sort, setSort] = useState<PublicSort>('new');
  // Search pages with a document cursor (its sorts are not all on `timestamp`).
  const publicCursor = useRef<QueryDocumentSnapshot | null>(null);
  const { colors: tc } = useTheme();
  const online = useOnline();
  const { profile } = useAuth();
  const router = useRouter();
  const params = useLocalSearchParams<{ postId?: string; commentId?: string; scrollToPostId?: string }>();

  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);
  // Posts and complaints are explained HERE, the first time the Feed is opened, by a small card
  // over the real feed (they used to be two steps of the welcome tour). Once, ever; never over a
  // post someone was sent to, and never while the welcome tour is up.
  const isFocused = useIsFocused();
  const { isActive: tourActive } = useTour();
  const [introOpen, setIntroOpen] = useState(false);
  const introAsked = useRef(false);
  useEffect(() => {
    if (isPublic || loading || !isFocused || tourActive || introAsked.current) return;
    if (params.postId || params.scrollToPostId) return;
    introAsked.current = true;
    // "post" = the old post tutorial was finished: those people have seen all of this.
    Promise.all([getSeen('feed_intro'), getSeen('post')]).then(([seen, old]) => {
      if (!seen && !old) setIntroOpen(true);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPublic, loading, isFocused, tourActive]);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [showMine, setShowMine] = useState(false);
  // Transient, session-only override that reveals the user's own posts right after they create one
  // (arriving with scrollToPostId). Kept SEPARATE from showMine so it never persists or silently
  // changes the saved "show my posts" preference.
  const [forceShowMine, setForceShowMine] = useState(false);
  const [selectedPost, setSelectedPost] = useState<Post | null>(null);
  const [targetCommentId, setTargetCommentId] = useState<string | undefined>(undefined);
  const listRef = useRef<FlatList<Post>>(null);
  const handledPostIdRef = useRef<string | null>(null);
  const handledScrollIdRef = useRef<string | null>(null);

  const [menuFor, setMenuFor] = useState<Post | null>(null);
  const [editingPost, setEditingPost] = useState<Post | null>(null);
  // Shows the edit modal's dismiss-keyboard icon (the old iOS InputAccessoryView Done bar
  // renders blank on the new architecture).
  const [kbVisible, setKbVisible] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setKbVisible(true));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKbVisible(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  const [editTitle, setEditTitle] = useState('');
  const [editContent, setEditContent] = useState('');
  const [editUrl, setEditUrl] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [blockedUids, setBlockedUids] = useState<Set<string>>(new Set());
  const [silencedPostIds, setSilencedPostIds] = useState<Set<string>>(new Set());

  // cache: uid → { label (display name), username (slug for profile route), commentsEnabled }
  // Backed by module scope so it survives remounts.
  const authorCache = useRef(moduleAuthorCache);
  // friend uid set
  const friendUids = useRef<Set<string>>(new Set());
  const emptyRetryRef = useRef(0); // fresh-friendship empty-feed retries (see initialLoad)
  const injectedScrollPostRef = useRef<string | null>(null); // just-created post injection guard
  // friends-of-friends uid set (session cache, kept separate from friends)
  const fofUids = useRef<Set<string>>(new Set());
  // last seen value of my Profiles/{me}.friendsOfFriendsPosts flag
  const prevFofFlagRef = useRef<boolean | null>(null);
  // oldest timestamp loaded so far (for pagination cursor)
  const oldestTs = useRef<number>(Date.now());
  // ids already shown, so the '<=' cursor boundary doesn't re-add or skip equal-ts posts
  const seenIdsRef = useRef<Set<string>>(new Set());
  // pull-to-refresh state
  const [refreshing, setRefreshing] = useState(false);

  // my global comments setting, from cached profile, no extra read
  const myGlobalCommentsEnabled = profile?.commentsEnabled ?? false;

  // ── persist show-mine toggle ────────────────────────────────────────────────
  useEffect(() => {
    AsyncStorage.getItem(prefKey())
      .then((v) => {
        if (v != null) setShowMine(v === '1');
      })
      .catch(() => {});
     
  }, []);
  useEffect(() => {
    AsyncStorage.setItem(prefKey(), showMine ? '1' : '0').catch(() => {});
  }, [showMine]);

  // Reveal the user's own new post when they land here with a scrollToPostId (e.g. just created a
  // post), so it isn't hidden by the default "hide my posts" filter. This is a SESSION-ONLY latch,
  // NOT a preference change: the saved showMine value is untouched, so a later cold launch still
  // respects what the user actually chose.
  useEffect(() => {
    if (params.scrollToPostId) setForceShowMine(true);
  }, [params.scrollToPostId]);

  // ── block list ──────────────────────────────────────────────────────────────
  useEffect(() => {
    const me = auth.currentUser?.uid;
    if (!me) return;
    return onSnapshot(collection(db, 'users', me, 'blocks'), (snap) => {
      const s = new Set<string>();
      snap.forEach((d) => s.add(d.id));
      setBlockedUids(s);
    });
  }, []);

  // ── silenced posts (comment-on-comment notifications muted per post) ─────────
  useEffect(() => {
    const me = auth.currentUser?.uid;
    if (!me) return;
    return onSnapshot(collection(db, 'users', me, 'silencedPosts'), (snap) => {
      const s = new Set<string>();
      snap.forEach((d) => s.add(d.id));
      setSilencedPostIds(s);
    });
  }, []);

  // ── build friend uid set (one-time, refreshed on friend changes) ────────────
  const followeesRef = useRef<string[]>([]);
  const loadFriends = useCallback(async (): Promise<Set<string>> => {
    const me = auth.currentUser?.uid;
    if (!me) return new Set();
    const uids = new Set<string>();
    uids.add(me);

    await Promise.allSettled([
      // Friends doc
      getDoc(doc(db, 'Friends', me)).then((snap) => {
        if (snap.exists()) {
          ((snap.data().friends ?? []) as any[]).forEach((f) => { if (f?.uid) uids.add(f.uid); });
        }
      }),
      // FriendEdges
      getDocs(query(collection(db, 'FriendEdges'), where('uids', 'array-contains', me))).then((snap) => {
        snap.forEach((d) => {
          const arr: string[] = (d.data() as any)?.uids ?? [];
          arr.forEach((u) => { if (u !== me) uids.add(u); });
        });
      }),
      // subcollection
      getDocs(collection(db, 'users', me, 'friends')).then((snap) => {
        snap.forEach((d) => { const f: any = d.data(); if (f?.uid) uids.add(f.uid); });
      }),
    ]);

    friendUids.current = uids;

    // Who I follow (public profiles): their public posts join the feed (see loadPage).
    try {
      const fs = await getDocs(query(collection(db, 'Follows'), where('followerUid', '==', me)));
      followeesRef.current = Array.from(
        new Set(fs.docs.map((d) => String((d.data() as any)?.followeeUid || '')).filter((u) => u && u !== me))
      );
    } catch {
      followeesRef.current = [];
    }

    // friends-of-friends: only when I opted in; the callable enforces mutual opt-in
    const fof = new Set<string>();
    try {
      const mySnap = await getDoc(doc(db, 'Profiles', me));
      if (mySnap.exists() && (mySnap.data() as any)?.friendsOfFriendsPosts === true) {
        const getFriendsOfFriends = httpsCallable<void, { uids: string[] }>(
          getFunctions(),
          'getFriendsOfFriends'
        );
        const result = await getFriendsOfFriends();
        const returned = Array.isArray(result.data?.uids) ? result.data.uids : [];
        returned.forEach((u) => {
          if (typeof u === 'string' && u && u !== me && !uids.has(u)) fof.add(u);
        });
      }
    } catch (err) {
      // FoF must never break the feed (offline, callable not deployed yet)
      if (__DEV__) console.warn('Feed friends-of-friends load failed:', err);
    }
    fofUids.current = fof;

    return new Set([...Array.from(uids), ...Array.from(fof)]);
  }, []);

  // ── resolve author label + commentsEnabled for a batch of uids ─────────────
  const resolveAuthors = useCallback(async (uids: string[]) => {
    const missing = uids.filter((u) => !authorCache.current[u]);
    if (!missing.length) return;
    await Promise.allSettled(
      missing.map(async (uid) => {
        try {
          const snap = await getDoc(doc(db, 'Profiles', uid));
          const data: any = snap.exists() ? snap.data() : {};
          const username = (data.username || '').trim();
          const label = (data.displayName || username || '').trim() || 'Friend';
          authorCache.current[uid] = { label, username, commentsEnabled: data.commentsEnabled === true };
        } catch {
          authorCache.current[uid] = { label: 'Friend', username: '', commentsEnabled: false };
        }
      })
    );
  }, []);

  // One Posts doc -> one card's data.
  const buildPost = useCallback((d: QueryDocumentSnapshot): Post => {
    const data = d.data() as any;
    const uid = String(data.author ?? '');
    const author = authorCache.current[uid] ?? { label: 'Friend', username: '', commentsEnabled: false };
    // The query orders + cursors on the numeric `timestamp` field, so _timestamp
    // (used for sort AND the next cursor) MUST come from that same field or the
    // '<=' boundary would skip/duplicate. timestampServer is only a display fallback
    // for createdAt (authoritative wall-clock, immune to client skew).
    const cursorTs = toTimestamp(data.timestamp ?? data.createdAt);
    const displayTs = data.timestampServer ?? data.timestamp ?? data.createdAt;
    return {
      id: d.id,
      authorUid: uid,
      authorUsername: author.label,
      authorUsernameSlug: author.username,
      content: data.content ?? '',
      title: data.title ?? '',
      createdAt: toDate(displayTs),
      url: data.url ?? data.link ?? data.href ?? undefined,
      commentsEnabled: data.commentsEnabled !== false,
      authorCommentsEnabled: author.commentsEnabled,
      complaint: data.complaint === true,
      spice: typeof data.spice === 'number' ? data.spice : undefined,
      feedHidden: data.feedHidden === true,
      isPublic: data.public === true,
      commentCount: typeof data.commentCount === 'number' ? data.commentCount : undefined,
      _timestamp: cursorTs,
    };
  }, []);

  // ── Search: one page of public posts ────────────────────────────────────────
  // `public` is stamped by the server on every post whose author has a public profile, and the
  // equality filter is what proves the read rule.
  const loadPublicPage = useCallback(async (
    sortBy: PublicSort,
    after: QueryDocumentSnapshot | null,
    seenIds: Set<string>,
  ): Promise<{ posts: Post[]; last: QueryDocumentSnapshot | null; exhausted: boolean }> => {
    const order = sortBy === 'top'
      ? [orderBy('commentCount', 'desc'), orderBy('timestamp', 'desc')]
      : [orderBy('timestamp', sortBy === 'old' ? 'asc' : 'desc')];
    const mine = auth.currentUser?.uid;
    const page: Post[] = [];
    let cursor = after;
    let exhausted = false;
    // Some of what comes back is not shown (a complaint kept off feeds, an author who blocked me),
    // and a page made only of those would look like "nothing here" above a Load more button. So
    // keep reading until there is something to show, the list ends, or a sane cap is hit.
    for (let round = 0; round < 5 && page.length === 0 && !exhausted; round++) {
      const snap = await getDocs(
        query(
          collection(db, 'Posts'),
          where('public', '==', true),
          ...order,
          ...(cursor ? [startAfter(cursor)] : []),
          limit(PAGE_SIZE)
        )
      );
      exhausted = snap.docs.length < PAGE_SIZE;
      cursor = snap.docs[snap.docs.length - 1] ?? cursor;
      const fresh = snap.docs.map(buildPost).filter((p) => !seenIds.has(p.id));
      fresh.forEach((p) => seenIds.add(p.id));
      await resolveBlockedBy(Array.from(new Set(fresh.map((p) => p.authorUid))));
      page.push(...fresh.filter((p) => !moduleBlockedBy[p.authorUid] && (!p.feedHidden || p.authorUid === mine)));
    }
    return { posts: page, last: cursor, exhausted };
  }, [buildPost]);

  // ── load one page of posts ──────────────────────────────────────────────────
  // ONE query, scoped by audience: where('audienceUids','array-contains', me).
  //
  // This replaced a fan-out that chunked friend uids 30 at a time into parallel
  // where('author','in', chunk) queries. That shape existed because the reader had to name every
  // author it was allowed to see, which also meant the RULES could not enforce anything better than
  // "any signed-in user may read any post". `audienceUids` is stamped server-side (functions/src/
  // audience.ts) with the author's friends, plus friends-of-friends when both sides opted in, so the
  // audience is now expressed on the document and the rule enforces it.
  //
  // Collapsing to a single query also removes the cross-chunk cursor hazard: there is no longer a
  // "truncated chunk" whose older posts could be skipped, so the cursor is simply the oldest post on
  // this page. seenIds still carries de-dupe state across pages so equal-timestamp posts at a '<='
  // boundary aren't lost or duplicated.
  const loadPage = useCallback(async (
    me: string,
    olderThanOrEq: number,
    seenIds: Set<string>,
  ): Promise<{ posts: Post[]; nextCursor: number; exhausted: boolean }> => {
    if (!me) return { posts: [], nextCursor: 0, exhausted: true };

    // TWO SOURCES, read at the same cursor and merged newest-first:
    //   1. friends (and friends-of-friends): posts whose audience list names me;
    //   2. people I FOLLOW: their public posts, asked for by author (30 authors per query, the
    //      'in' limit). Followers are deliberately not copied onto each post (see audience.ts).
    // Each query returns its own newest PAGE_SIZE at or below the cursor, so after merging, the
    // oldest post kept is a safe cursor for all of them: anything older is simply read next time.
    const followees = followeesRef.current;
    const followChunks: string[][] = [];
    for (let i = 0; i < followees.length; i += 30) followChunks.push(followees.slice(i, i + 30));
    const snaps = await Promise.all([
      getDocs(
        query(
          collection(db, 'Posts'),
          where('audienceUids', 'array-contains', me),
          orderBy('timestamp', 'desc'),
          where('timestamp', '<=', olderThanOrEq),
          limit(PAGE_SIZE)
        )
      ),
      ...followChunks.map((authors) =>
        getDocs(
          query(
            collection(db, 'Posts'),
            where('public', '==', true),
            where('author', 'in', authors),
            orderBy('timestamp', 'desc'),
            where('timestamp', '<=', olderThanOrEq),
            limit(PAGE_SIZE)
          )
        ).catch(() => null) // a followed-posts hiccup must not blank the friends feed
      ),
    ]);
    const snap = snaps[0]!;
    const followDocs = snaps.slice(1).flatMap((x) => (x ? x.docs : []));

    const collected: Post[] = [
      ...snap.docs.map(buildPost),
      // A followed author's "my profile only" posts stay on their profile.
      ...followDocs.filter((d) => (d.data() as any)?.feedHidden !== true).map(buildPost),
    ];

    // De-dupe against posts already shown (across pages), then sort newest-first.
    const deduped = collected.filter((p) => !seenIds.has(p.id));
    deduped.sort((a, b) => b._timestamp - a._timestamp);
    const pageSlice = deduped.slice(0, PAGE_SIZE);
    pageSlice.forEach((p) => seenIds.add(p.id));

    // Cursor: the oldest post shown this page. When every returned doc was already seen the slice is
    // empty, so fall back to the oldest doc the query actually returned; using olderThanOrEq there
    // would leave the cursor parked and page forever over the same rows.
    const lasts = snaps
      .map((x) => (x && x.docs.length ? (x.docs[x.docs.length - 1].data() as any) : null))
      .filter(Boolean)
      .map((d: any) => toTimestamp(d.timestamp ?? d.createdAt));
    const oldestReturned = lasts.length ? Math.min(...lasts) : olderThanOrEq;
    const nextCursor = pageSlice.length ? pageSlice[pageSlice.length - 1]._timestamp : oldestReturned;

    // Every source came back short: the end of everything this reader can see.
    const exhausted = snaps.every((x) => !x || x.docs.length < PAGE_SIZE);

    return { posts: pageSlice, nextCursor, exhausted };
  }, [buildPost]);

  // ── patch already-built posts with freshly resolved author labels ──────────
  // loadPage builds posts from whatever author cache exists; after resolving the
  // DISTINCT authors actually present we re-apply their labels so nothing renders
  // as a stale "Friend" placeholder.
  const applyAuthorLabels = useCallback((page: Post[]): Post[] =>
    page.map((p) => {
      const a = authorCache.current[p.authorUid];
      return a ? { ...p, authorUsername: a.label, authorUsernameSlug: a.username, authorCommentsEnabled: a.commentsEnabled } : p;
    })
  , []);

  // ── initial load ────────────────────────────────────────────────────────────
  const initialLoad = useCallback(async () => {
    setLoading(true);
    try {
      seenIdsRef.current = new Set();
      if (isPublic) {
        const r = await loadPublicPage(sort, null, seenIdsRef.current);
        await resolveAuthors(Array.from(new Set(r.posts.map((p) => p.authorUid).filter(Boolean))));
        publicCursor.current = r.last;
        setHasMore(!r.exhausted);
        setPosts(applyAuthorLabels(r.posts));
        return;
      }
      // loadFriends still runs: it populates friendUids/fofUids, which the refresh listeners and
      // the "show mine" filter rely on. The PAGE query no longer needs the uid list, because the
      // audience now lives on the documents.
      await loadFriends();
      const me = auth.currentUser?.uid ?? '';
      // '<=' with a far-future cursor so the newest post is included.
      const { posts: rawPage, nextCursor, exhausted } = await loadPage(me, Date.now() + 1000, seenIdsRef.current);
      // Resolve Profiles only for the distinct authors actually present in this page.
      await resolveAuthors(Array.from(new Set(rawPage.map((p) => p.authorUid).filter(Boolean))));
      const page = applyAuthorLabels(rawPage);
      oldestTs.current = nextCursor;
      setHasMore(!exhausted && page.length > 0);

      const seen = new Map<string, Post>();
      page.forEach((p) => seen.set(p.id, p));
      setPosts(Array.from(seen.values()));

      // Fresh-friendship self-heal: right after adding a friend (the add-Brian first-friend path
      // especially), the server needs a few seconds to restamp audienceUids onto the new friend's
      // existing posts, so this first audience-scoped query can legitimately come back empty even
      // though the friendship exists. Retry quietly a couple of times instead of stranding a brand
      // new user on an empty feed until they happen to leave and come back.
      if (seen.size === 0 && friendUids.current.size > 0 && emptyRetryRef.current < 2) {
        emptyRetryRef.current += 1;
        setTimeout(() => {
          oldestTs.current = Date.now() + 1000;
          initialLoadRef.current?.();
        }, 2500);
      } else if (seen.size > 0) {
        emptyRetryRef.current = 0;
      }
    } catch (err) {
      if (__DEV__) console.error('Feed initial load error:', err);
    } finally {
      setLoading(false);
    }
  }, [loadFriends, resolveAuthors, loadPage, applyAuthorLabels, isPublic, sort, loadPublicPage]);
  const initialLoadRef = useRef<(() => void) | null>(null);
  useEffect(() => { initialLoadRef.current = initialLoad; }, [initialLoad]);

  // ── load more (pagination) ──────────────────────────────────────────────────
  const loadMore = useCallback(async () => {
    press();
    // Never paginate while a pull-to-refresh is resetting the cursor + seenIds, or the two
    // races clobber oldestTs and re-merge onto a freshly-replaced list.
    if (loadingMore || refreshing || !hasMore || !oldestTs.current) return;
    setLoadingMore(true);
    try {
      if (isPublic) {
        const r = await loadPublicPage(sort, publicCursor.current, seenIdsRef.current);
        await resolveAuthors(Array.from(new Set(r.posts.map((p) => p.authorUid).filter(Boolean))));
        publicCursor.current = r.last;
        if (r.exhausted) setHasMore(false);
        // Appended in query order: Search is not always newest-first.
        if (r.posts.length) setPosts((prev) => [...prev, ...applyAuthorLabels(r.posts)]);
        return;
      }
      const me = auth.currentUser?.uid ?? '';
      const prevCursor = oldestTs.current;
      const { posts: rawPage, nextCursor, exhausted } = await loadPage(me, prevCursor, seenIdsRef.current);
      await resolveAuthors(Array.from(new Set(rawPage.map((p) => p.authorUid).filter(Boolean))));
      const page = applyAuthorLabels(rawPage);
      // Advance cursor even on an empty slice so a truncated-but-all-seen page keeps moving.
      oldestTs.current = nextCursor;
      // Stall guard: an all-seen page that can't move the cursor would loop forever.
      // If we added nothing new and the cursor didn't advance, we're done.
      if (exhausted || (!page.length && nextCursor >= prevCursor)) setHasMore(false);
      if (!page.length) return;

      setPosts((prev) => {
        const seen = new Map<string, Post>(prev.map((p) => [p.id, p]));
        page.forEach((p) => { if (!seen.has(p.id)) seen.set(p.id, p); });
        return Array.from(seen.values()).sort((a, b) => b._timestamp - a._timestamp);
      });
    } catch (err) {
      if (__DEV__) console.error('Feed loadMore error:', err);
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, refreshing, hasMore, loadPage, resolveAuthors, applyAuthorLabels, isPublic, sort, loadPublicPage]);

  // ── pull-to-refresh ──────────────────────────────────────────────────────────
  // Resets the cursor + hasMore and re-runs the initial load (mirrors the
  // friend-change refresh path). Uses `refreshing` so the spinner shows in the
  // pull control rather than swapping the list for the skeleton.
  const onRefresh = useCallback(async () => {
    if (loadingMore) return; // don't start a refresh on top of an in-flight pagination
    tap();
    setRefreshing(true);
    oldestTs.current = Date.now() + 1000;
    setHasMore(true);
    try {
      await initialLoad();
    } finally {
      setRefreshing(false);
    }
  }, [initialLoad, loadingMore]);

  useEffect(() => { initialLoad(); }, [initialLoad]);

  // ── live refresh on friend changes, skip the first snapshot (it's just the initial delivery) ──
  useEffect(() => {
    const me = auth.currentUser?.uid;
    if (!me) return;
    let debounce: ReturnType<typeof setTimeout>;
    const triggerRefresh = () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        // keep author cache, names don't change just because friends list changed
        oldestTs.current = Date.now() + 1000;
        setHasMore(true);
        initialLoad();
      }, 800);
    };
    const makeRefresh = (skip: { val: boolean }) => () => {
      if (skip.val) { skip.val = false; return; }
      triggerRefresh();
    };
    const skipObjA = { val: true };
    const skipObjB = { val: true };
    const unsubA = onSnapshot(collection(db, 'users', me, 'friends'), makeRefresh(skipObjA), () => {});
    const unsubB = onSnapshot(query(collection(db, 'FriendEdges'), where('uids', 'array-contains', me)), makeRefresh(skipObjB), () => {});
    // re-init when MY friendsOfFriendsPosts flag flips (toggled in advanced settings);
    // watch only this field's value transitions, ignore unrelated profile changes
    const unsubC = onSnapshot(doc(db, 'Profiles', me), (snap) => {
      const flag = snap.exists() && (snap.data() as any)?.friendsOfFriendsPosts === true;
      if (prevFofFlagRef.current === null) { prevFofFlagRef.current = flag; return; }
      if (prevFofFlagRef.current === flag) return;
      prevFofFlagRef.current = flag;
      triggerRefresh();
    }, () => {});
    return () => { clearTimeout(debounce); unsubA(); unsubB(); unsubC(); };
  }, [initialLoad]);

  // Effective "show mine" = the saved preference OR the transient post-creation latch.
  const effectiveShowMine = showMine || forceShowMine;
  // Long posts opened in place with "Read more" (this visit only).
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const insets = useSafeAreaInsets();

  // ── filter ──────────────────────────────────────────────────────────────────
  // ── personal author filter (currently Brian-only, see canFilterAuthors) ─────
  // Hide chosen friends from MY feed view only: pure client-side display preference, persisted
  // per account. First use case is hiding test accounts; the plan is to open it to everyone as
  // "curate your feed" (want someone's beacons but not their takes) once it has been lived with.
  const canFilterAuthors = profile?.username === 'brain';
  const [hiddenAuthors, setHiddenAuthors] = useState<Set<string>>(new Set());
  const [filterOpen, setFilterOpen] = useState(false);
  const hiddenKey = () => `feed_hiddenAuthors:${auth.currentUser?.uid ?? 'anon'}`;
  useEffect(() => {
    AsyncStorage.getItem(hiddenKey())
      .then((v) => { if (v) setHiddenAuthors(new Set(JSON.parse(v))); })
      .catch(() => {});
     
  }, []);
  const toggleHiddenAuthor = useCallback((uid: string) => {
    selection();
    setHiddenAuthors((prev) => {
      const next = new Set(prev);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      AsyncStorage.setItem(hiddenKey(), JSON.stringify(Array.from(next))).catch(() => {});
      return next;
    });
  }, []);
  // Distinct authors present in the loaded feed (the practical filter surface; names come from
  // the same resolution the cards use).
  const filterableAuthors = useMemo(() => {
    const me = auth.currentUser?.uid;
    const byUid = new Map<string, string>();
    posts.forEach((p) => {
      if (!p.authorUid || p.authorUid === me) return;
      if (!byUid.has(p.authorUid)) byUid.set(p.authorUid, p.authorUsername || 'Friend');
    });
    // Keep already-hidden authors listed even if their posts aren't loaded right now,
    // otherwise a hidden author can never be un-hidden.
    hiddenAuthors.forEach((uid) => { if (!byUid.has(uid)) byUid.set(uid, authorCache.current[uid]?.label || 'Friend'); });
    return Array.from(byUid.entries()).map(([uid, name]) => ({ uid, name }));
  }, [posts, hiddenAuthors]);

  const displayedPosts = useMemo(() => {
    const me = auth.currentUser?.uid;
    if (isPublic) {
      // Search shows everyone's public posts, mine included. A complaint kept out of feeds stays
      // out of here too (it is still on its author's profile).
      const all = posts.filter((p) => !p.feedHidden);
      return blockedUids.size ? all.filter((p) => !blockedUids.has(p.authorUid)) : all;
    }
    let base = effectiveShowMine || !me ? posts : posts.filter((p) => p.authorUid !== me);
    // A complaint kept out of feeds is only ever in its own author's.
    base = base.filter((p) => !p.feedHidden || p.authorUid === me);
    if (blockedUids.size) base = base.filter((p) => !blockedUids.has(p.authorUid));
    if (canFilterAuthors && hiddenAuthors.size) base = base.filter((p) => !hiddenAuthors.has(p.authorUid));
    return base;
  }, [posts, effectiveShowMine, blockedUids, canFilterAuthors, hiddenAuthors, isPublic]);

  // ── deep link: post comment notification ────────────────────────────────────
  // Opens the comments modal for the target post, scrolls feed to it, and
  // forwards an optional commentId so the modal can scroll to the comment.
  useEffect(() => {
    const pid = params.postId;
    if (!pid) {
      handledPostIdRef.current = null;
      return;
    }
    if (handledPostIdRef.current === pid) return;

    const found = posts.find((p) => p.id === pid);
    if (found) {
      handledPostIdRef.current = pid;
      setSelectedPost(found);
      setTargetCommentId(params.commentId || undefined);
      const idx = displayedPosts.findIndex((p) => p.id === pid);
      if (idx >= 0) {
        requestAnimationFrame(() =>
          listRef.current?.scrollToIndex({ index: idx, animated: true, viewPosition: 0.3 })
        );
      }
      router.setParams({ postId: undefined as any, commentId: undefined as any });
      return;
    }
    if (loading) return;

    handledPostIdRef.current = pid;
    const cid = params.commentId || undefined;
    let cancelled = false;
    (async () => {
      try {
        const snap = await getDoc(doc(db, 'Posts', pid));
        if (cancelled || !snap.exists()) return;
        const d: any = snap.data();
        // Posts are written with author/timestamp/link/authorName (see create-post.tsx),
        // NOT authorUid/createdAt/url/authorUsername. Map the real field names, else
        // authorUid is '' and PostComments throws on doc(db,'Profiles','').
        const authorUid = d?.author ?? d?.authorUid ?? '';
        const ts = toTimestamp(d?.timestampServer ?? d?.timestamp ?? d?.createdAt) || Date.now();
        const cached = authorUid ? authorCache.current[authorUid] : undefined;
        setSelectedPost({
          id: pid,
          authorUid,
          authorUsername: cached?.label ?? d?.authorName ?? d?.authorUsername ?? '',
          authorUsernameSlug: cached?.username ?? d?.authorName ?? d?.authorUsername ?? '',
          content: d?.content || '',
          title: d?.title,
          createdAt: new Date(ts),
          url: d?.url ?? d?.link,
          commentsEnabled: d?.commentsEnabled,
          authorCommentsEnabled: cached?.commentsEnabled,
          complaint: d?.complaint === true,
          spice: typeof d?.spice === 'number' ? d.spice : undefined,
          feedHidden: d?.feedHidden === true,
          isPublic: d?.public === true,
          _timestamp: ts,
        });
        setTargetCommentId(cid);
      } catch {}
      if (!cancelled) router.setParams({ postId: undefined as any, commentId: undefined as any });
    })();
    return () => { cancelled = true; };
  }, [params.postId, params.commentId, loading, posts, displayedPosts, router]);

  // ── deep link: new post notification (scroll only, no modal) ────────────────
  useEffect(() => {
    const pid = params.scrollToPostId;
    if (!pid) {
      handledScrollIdRef.current = null;
      return;
    }
    if (handledScrollIdRef.current === pid) return;

    const idx = displayedPosts.findIndex((p) => p.id === pid);
    if (idx >= 0) {
      handledScrollIdRef.current = pid;
      requestAnimationFrame(() =>
        listRef.current?.scrollToIndex({ index: idx, animated: true, viewPosition: 0.3 })
      );
      router.setParams({ scrollToPostId: undefined as any });
      return;
    }
    if (loading) return;

    // Loaded but the target is missing. For a JUST-CREATED post that's expected: the server
    // audience-stamping trigger hasn't run yet, so the scoped feed query cannot return it even
    // though we know it exists (we wrote it seconds ago). Never let a data race make the feed
    // lie to the user about their own post: fetch the doc directly, inject it, and force
    // "show mine" on; the effect re-runs when the list updates and lands the scroll.
    if (injectedScrollPostRef.current !== pid) {
      injectedScrollPostRef.current = pid;
      (async () => {
        try {
          const snap = await getDoc(doc(db, 'Posts', pid));
          if (!snap.exists()) return;
          const d: any = snap.data();
          const authorUid = d?.author ?? d?.authorUid ?? '';
          const ts = toTimestamp(d?.timestampServer ?? d?.timestamp ?? d?.createdAt) || Date.now();
          const cached = authorUid ? authorCache.current[authorUid] : undefined;
          const built: Post = {
            id: pid,
            authorUid,
            authorUsername: cached?.label ?? d?.authorName ?? d?.authorUsername ?? '',
            authorUsernameSlug: cached?.username ?? d?.authorName ?? d?.authorUsername ?? '',
            content: d?.content || '',
            title: d?.title,
            createdAt: new Date(ts),
            url: d?.url ?? d?.link,
            commentsEnabled: d?.commentsEnabled,
            authorCommentsEnabled: cached?.commentsEnabled,
            complaint: d?.complaint === true,
            spice: typeof d?.spice === 'number' ? d.spice : undefined,
            feedHidden: d?.feedHidden === true,
          isPublic: d?.public === true,
            _timestamp: ts,
          };
          setForceShowMine(true);
          setPosts((prev) =>
            prev.some((p) => p.id === pid)
              ? prev
              : [built, ...prev].sort((a, b) => b._timestamp - a._timestamp)
          );
        } catch {
          // Unreadable (deleted?): stop retrying, clear the param.
          handledScrollIdRef.current = pid;
          router.setParams({ scrollToPostId: undefined as any });
        }
      })();
      return;
    }

    // Already injected once and it's STILL not visible: genuinely gone. Give up.
    handledScrollIdRef.current = pid;
    router.setParams({ scrollToPostId: undefined as any });
  }, [params.scrollToPostId, loading, displayedPosts, router]);

  // ── actions ─────────────────────────────────────────────────────────────────
  const handleReport = useCallback((p: Post) => {
    Alert.alert('Report post?', 'Are you sure you want to report this post?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Report', style: 'destructive',
        onPress: async () => {
          warning();
          const me = auth.currentUser?.uid;
          if (!me) return;
          try {
            await addDoc(collection(db, 'Reports'), {
              targetType: 'post', targetId: p.id, targetOwnerUid: p.authorUid,
              targetOwnerUsername: p.authorUsername || null,
              reporterUid: me, createdAt: serverTimestamp(), status: 'open',
              snippet: String(p.title || '').slice(0, 100),
              contentSnippet: String(p.content || '').slice(0, 300),
              url: p.url || null,
            });
            Alert.alert('Thanks', 'We received your report.');
          } catch (e: any) { Alert.alert('Report failed', e?.message ?? 'Try again.'); }
        },
      },
    ]);
  }, []);

  const handleBlock = useCallback((p: Post) => {
    Alert.alert('Block user?', `You will no longer see posts from ${p.authorUsername}. Are you sure?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Block', style: 'destructive',
        onPress: async () => {
          warning();
          const me = auth.currentUser?.uid;
          if (!me || p.authorUid === me) return;
          try {
            await setDoc(doc(db, 'users', me, 'blocks', p.authorUid), { blockedAt: serverTimestamp() });
            Alert.alert('Blocked', 'You will no longer see this user\u2019s content.');
          } catch (e: any) { Alert.alert('Block failed', e?.message ?? 'Try again.'); }
        },
      },
    ]);
  }, []);

  const handleToggleComments = useCallback(async (p: Post) => {
    const me = auth.currentUser?.uid;
    if (!me || p.authorUid !== me) return;
    const next = !(p.commentsEnabled !== false);
    try {
      await updateDoc(doc(db, 'Posts', p.id), { commentsEnabled: next });
      setPosts((prev) => prev.map((post) => post.id === p.id ? { ...post, commentsEnabled: next } : post));
    } catch (e: any) { Alert.alert('Failed', e?.message ?? 'Try again.'); }
  }, []);

  const handleToggleSilencePost = useCallback(async (p: Post) => {
    const me = auth.currentUser?.uid;
    if (!me) return;
    const ref = doc(db, 'users', me, 'silencedPosts', p.id);
    const isSilenced = silencedPostIds.has(p.id);
    try {
      if (isSilenced) {
        await deleteDoc(ref);
      } else {
        await setDoc(ref, { silencedAt: serverTimestamp() });
      }
    } catch (e: any) { Alert.alert('Failed', e?.message ?? 'Try again.'); }
  }, [silencedPostIds]);

  const handleDeletePost = useCallback((p: Post) => {
    Alert.alert('Delete post?', 'This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive',
        onPress: async () => {
          warning();
          try {
            await deleteDoc(doc(db, 'Posts', p.id));
            setPosts((prev) => prev.filter((post) => post.id !== p.id));
          } catch (e: any) { Alert.alert('Failed', e?.message ?? 'Try again.'); }
        },
      },
    ]);
  }, []);

  const handleStartEdit = useCallback((p: Post) => {
    setEditingPost(p);
    setEditTitle(p.title || '');
    setEditContent(p.content);
    setEditUrl(p.url || '');
  }, []);

  const handleSaveEdit = useCallback(async () => {
    press();
    if (!editingPost) return;
    const content = editContent.trim();
    if (!content) { Alert.alert('Content required'); return; }
    setEditSaving(true);
    try {
      const updates: any = { content, title: editTitle.trim() || '' };
      if (editUrl.trim()) updates.url = editUrl.trim();
      else updates.url = '';
      await updateDoc(doc(db, 'Posts', editingPost.id), updates);
      setPosts((prev) => prev.map((p) => p.id === editingPost.id
        ? { ...p, content, title: updates.title, url: updates.url || undefined }
        : p
      ));
      setEditingPost(null);
    } catch (e: any) {
      Alert.alert('Failed', e?.message ?? 'Try again.');
    } finally {
      setEditSaving(false);
    }
  }, [editingPost, editTitle, editContent, editUrl]);

  // ── render ──────────────────────────────────────────────────────────────────
  // Not while a comment thread is open: the skeleton has no comments modal, so a background reload
  // (the empty-feed retry, a friend change) used to close the thread and lose what was being typed.
  if (loading && !refreshing && !selectedPost) {
    return (
      <>
        <SafeAreaView style={{ flex: 1, backgroundColor: tc.bg }} edges={['top', 'left', 'right']}>
          <View style={[styles.list, { flex: 1, backgroundColor: tc.bg }]}>
            <View style={[styles.headerCol, { backgroundColor: tc.card, borderBottomColor: tc.border }]}>
              <Text style={[styles.headerTitle, !isPublic && styles.headerTitleInRow, { color: tc.text }]}>{isPublic ? 'Search' : 'Feed'}</Text>
              {isPublic ? (
                <View style={[styles.toggleBtn, { backgroundColor: tc.primary, opacity: 0.4 }]}>
                  <Text style={styles.toggleBtnText}>{PUBLIC_SORTS.find((o) => o.key === sort)?.label}</Text>
                </View>
              ) : null}
            </View>
            <SkeletonCard cardBg={tc.card} cardBorder={tc.border} shimmer={tc.skeleton} />
            <SkeletonCard cardBg={tc.card} cardBorder={tc.border} shimmer={tc.skeleton} />
            <SkeletonCard cardBg={tc.card} cardBorder={tc.border} shimmer={tc.skeleton} />
          </View>
          <BottomBar />
        </SafeAreaView>
      </>
    );
  }

  return (
    <>
      <IntroCard
        visible={introOpen}
        pages={FEED_PAGES}
        firstRun
        onClose={() => { setIntroOpen(false); void setSeen('feed_intro'); }}
      />
      <SafeAreaView style={{ flex: 1, backgroundColor: tc.bg }} edges={['top', 'left', 'right']}>
        <FlatList
          ref={listRef}
          style={{ flex: 1, backgroundColor: tc.bg }}
          data={displayedPosts}
          keyExtractor={(item) => item.id}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={tc.primary} colors={[tc.primary]} />
          }
          contentContainerStyle={[styles.list, { paddingBottom: 100, flexGrow: 1, backgroundColor: tc.bg }]}
          onScrollToIndexFailed={(info) => {
            // Item not yet measured (off-screen). Estimate offset, then retry.
            const offset = info.averageItemLength * info.index;
            listRef.current?.scrollToOffset({ offset, animated: false });
            setTimeout(() => {
              listRef.current?.scrollToIndex({ index: info.index, animated: true, viewPosition: 0.3 });
            }, 100);
          }}
          ListHeaderComponent={isPublic ? (
            <View style={[styles.headerCol, { backgroundColor: tc.card, borderBottomColor: tc.border }]}>
              <Text style={[styles.headerTitle, { color: tc.text }]}>Search</Text>
              <View style={styles.headerBtnRow} accessibilityRole="radiogroup">
                {PUBLIC_SORTS.map((o) => {
                  const on = sort === o.key;
                  return (
                    <Pressable
                      key={o.key}
                      onPress={() => {
                        if (on || loadingMore) return;
                        selection();
                        // Start clean: the old list and its cursor belong to the other sort.
                        publicCursor.current = null;
                        setPosts([]);
                        setHasMore(true);
                        setSort(o.key);
                      }}
                      style={({ pressed }) => [
                        styles.filterBtn,
                        { borderColor: on ? tc.primary : tc.border, backgroundColor: on ? tc.primary : tc.inputBg },
                        pressed && { opacity: 0.85 },
                      ]}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: on }}
                      accessibilityLabel={`Sort by ${o.label}`}
                    >
                      <Text style={[styles.filterBtnText, { color: on ? '#fff' : tc.subtle }]}>{o.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : (
            <View style={[styles.headerCol, { backgroundColor: tc.card, borderBottomColor: tc.border }]}>
              {/* One slim row: the title, and to its right two small icon toggles. Writing a post
                  is the floating button at the bottom right (thumb reach), not a header button. */}
              <View style={styles.headerRow}>
                <Text style={[styles.headerTitle, styles.headerTitleInRow, { color: tc.text }]}>Feed</Text>
                <View style={styles.headerIcons}>
                  <Pressable
                    onPress={() => {
                      tap();
                      // Toggle the DISPLAYED state. Hiding also clears the transient latch so a post
                      // just created can be hidden; the saved preference tracks the user's real choice.
                      if (effectiveShowMine) { setShowMine(false); setForceShowMine(false); }
                      else setShowMine(true);
                    }}
                    hitSlop={8}
                    style={({ pressed }) => [
                      styles.headerIconBtn,
                      { borderColor: effectiveShowMine ? tc.primary : tc.border, backgroundColor: effectiveShowMine ? tc.primary : tc.inputBg },
                      pressed && { opacity: 0.8 },
                    ]}
                    accessibilityRole="switch"
                    accessibilityState={{ checked: effectiveShowMine }}
                    accessibilityLabel="Show my own posts in the feed"
                  >
                    <Ionicons name={effectiveShowMine ? 'person' : 'person-outline'} size={17} color={effectiveShowMine ? '#fff' : tc.subtle} />
                  </Pressable>
                  {canFilterAuthors && (
                    <Pressable
                      onPress={() => { tap(); setFilterOpen(true); }}
                      hitSlop={8}
                      style={({ pressed }) => [
                        styles.headerIconBtn,
                        { borderColor: hiddenAuthors.size ? tc.primary : tc.border, backgroundColor: tc.inputBg },
                        pressed && { opacity: 0.8 },
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel={hiddenAuthors.size ? `Filter which friends show in your feed, ${hiddenAuthors.size} hidden` : 'Filter which friends show in your feed'}
                    >
                      <Ionicons name="funnel-outline" size={16} color={hiddenAuthors.size ? tc.primary : tc.subtle} />
                    </Pressable>
                  )}
                </View>
              </View>
            </View>
          )}
          ListEmptyComponent={
            online && isPublic ? (
              <View style={styles.emptyState}>
                <Text style={styles.emptyIcon}>🔎</Text>
                <Text style={[styles.emptyTitle, { color: tc.text }]}>No public posts yet</Text>
                <Text style={[styles.emptyBody, { color: tc.subtle }]}>
                  Posts from people with a public profile show up here.
                </Text>
              </View>
            ) : online ? (
              <View style={styles.emptyState}>
                <Text style={styles.emptyIcon}>📰</Text>
                <Text style={[styles.emptyTitle, { color: tc.text }]}>Your feed is quiet</Text>
                <Text style={[styles.emptyBody, { color: tc.subtle }]}>
                  Posts from your friends will show up here. Add some friends to get started.
                </Text>
                <Pressable
                  onPress={() => { tap(); router.push('/friends'); }}
                  style={({ pressed }) => [styles.emptyBtn, { backgroundColor: tc.primary }, pressed && { opacity: 0.85 }]}
                >
                  <Text style={styles.emptyBtnTxt}>Find Friends</Text>
                </Pressable>
              </View>
            ) : (
              <View style={styles.emptyState}>
                <Text style={styles.emptyIcon}>📡</Text>
                <Text style={[styles.emptyTitle, { color: tc.text }]}>No internet connection</Text>
                <Text style={[styles.emptyBody, { color: tc.subtle }]}>
                  Can{'’'}t load your feed right now. Check your connection and try again.
                </Text>
              </View>
            )
          }
          renderItem={({ item }) => {
            const commentsVisible = item.commentsEnabled !== false && item.authorCommentsEnabled === true;
            return (
              // The whole card opens the thread (inner pressables like the author link and the
              // menu dots still win their own taps), matching what users expect from a feed.
              <Pressable
                onPress={() => { tap(); setSelectedPost(item); }}
                style={({ pressed }) => [
                  styles.postContainer,
                  { backgroundColor: tc.postBg, borderColor: tc.border },
                  pressed && { opacity: 0.94 },
                ]}
              >
                <View style={styles.postHeaderRow}>
                  <Pressable
                    onPress={() => { tap(); item.authorUsernameSlug && router.push(`/profile/${item.authorUsernameSlug}`); }}
                    disabled={!item.authorUsernameSlug}
                  >
                    <Text style={[styles.postAuthor, { color: tc.text }, item.authorUsernameSlug && [styles.postAuthorLink, { color: tc.linkText }]]} numberOfLines={1} ellipsizeMode="tail">
                      {item.authorUsername}
                    </Text>
                  </Pressable>
                  <Text style={[styles.postWhen, { color: tc.subtle }]} accessibilityLabel={item.createdAt.toLocaleString()}>
                    {` · ${shortWhen(item.createdAt)}`}
                  </Text>
                  <Pressable
                    onPress={() => { tap(); setMenuFor(item); }}
                    hitSlop={10}
                    style={styles.menuBtn}
                    accessibilityRole="button"
                    accessibilityLabel="Post options"
                    accessibilityHint="Report, block, or manage this post"
                  >
                    <Text style={[styles.menuDots, { color: tc.subtle }]}>⋯</Text>
                  </Pressable>
                </View>

                {item.complaint ? (
                  <View style={styles.complaintTag} accessibilityLabel={`Complaint, ${Math.max(1, Math.min(4, item.spice ?? 1))} of 5 peppers`}>
                    <Text style={styles.complaintTagPeppers}>{'🌶️'.repeat(Math.max(1, Math.min(4, item.spice ?? 1)))}</Text>
                    <Text style={styles.complaintTagTxt}>
                      Complaint{item.feedHidden ? ' · only you see it here' : ''}
                    </Text>
                  </View>
                ) : null}
                {item.title ? (
                  <Text selectable style={[styles.postTitle, { color: tc.text }]} numberOfLines={2}>{item.title}</Text>
                ) : null}

                {item.url ? <LinkPreview url={item.url} /> : null}

                {/* A long post shows its opening and a "Read more": the feed stays scannable, and
                    the whole thing is one tap away without leaving the list. */}
                <LinkifiedText
                  text={item.content}
                  style={[styles.postContent, { color: tc.text }]}
                  linkColor={tc.linkText}
                  numberOfLines={isLong(item.content) && !expanded.has(item.id) ? CLAMP_LINES : undefined}
                />
                {isLong(item.content) && !expanded.has(item.id) ? (
                  <Pressable
                    onPress={() => { tap(); setExpanded((prev) => new Set(prev).add(item.id)); }}
                    hitSlop={8}
                    style={styles.readMoreBtn}
                    accessibilityRole="button"
                  >
                    <Text style={[styles.readMoreTxt, { color: tc.linkText }]}>Read more</Text>
                  </Pressable>
                ) : null}

                <View style={styles.postFooter}>
                  {commentsVisible ? (
                    <Pressable
                      onPress={() => { tap(); setSelectedPost(item); }}
                      hitSlop={8}
                      style={({ pressed }) => [styles.viewCommentsBtn, pressed && { opacity: 0.7 }]}
                    >
                      <Text style={[styles.viewCommentsTxt, { color: tc.linkText }]}>
                        💬 {commentLabel(item.commentCount)}
                      </Text>
                    </Pressable>
                  ) : <View />}
                </View>
              </Pressable>
            );
          }}
          ListFooterComponent={
            hasMore ? (
              <Pressable
                onPress={loadMore}
                disabled={loadingMore}
                style={({ pressed }) => [styles.loadMoreBtn, { backgroundColor: tc.primary }, pressed && { opacity: 0.8 }, loadingMore && { opacity: 0.6 }]}
              >
                {loadingMore
                  ? <ActivityIndicator color="#fff" />
                  : <Text style={styles.loadMoreTxt}>Load more</Text>
                }
              </Pressable>
            ) : (
              <Text style={[styles.endTxt, { color: tc.subtle }]}>You{'’'}re all caught up</Text>
            )
          }
        />
        {/* New post: the floating button, bottom right, where a thumb already is. */}
        {isPublic ? null : (
          <Pressable
            onPress={() => { tap(); router.navigate('/create-post'); }}
            style={({ pressed }) => [styles.fab, { bottom: 64 + Math.max(insets.bottom, 8) + 16 }, pressed && { opacity: 0.85, transform: [{ scale: 0.96 }] }]}
            accessibilityRole="button"
            accessibilityLabel="Write a new post"
          >
            <Ionicons name="create" size={26} color="#fff" />
          </Pressable>
        )}
        <BottomBar />
      </SafeAreaView>

      {/* Comments Modal */}
      <Modal visible={!!selectedPost} animationType="fade" transparent onRequestClose={() => setSelectedPost(null)}>
        {selectedPost && <PostComments post={selectedPost} targetCommentId={targetCommentId} onClose={() => { setSelectedPost(null); setTargetCommentId(undefined); }} />}
      </Modal>

      {/* Post Action Menu */}
      <Modal visible={!!menuFor} animationType="fade" transparent onRequestClose={() => setMenuFor(null)}>
        <Pressable style={[styles.menuBackdrop, { backgroundColor: tc.backdrop }]} onPress={() => setMenuFor(null)}>
          <Pressable style={[styles.menuSheet, { backgroundColor: tc.card }]} onPress={(e) => e.stopPropagation()}>
            {menuFor?.authorUid === auth.currentUser?.uid ? (
              <Pressable style={styles.menuRow} onPress={() => { const p = menuFor; setMenuFor(null); if (p) handleStartEdit(p); }}>
                <Text style={[styles.menuText, { color: tc.text }]}>Edit post</Text>
              </Pressable>
            ) : null}

            {menuFor?.authorUid === auth.currentUser?.uid ? (
              <Pressable style={styles.menuRow} onPress={() => { const p = menuFor; setMenuFor(null); if (p) handleDeletePost(p); }}>
                <Text style={[styles.menuText, { color: tc.danger }]}>Delete post</Text>
              </Pressable>
            ) : null}

            {menuFor?.authorUid === auth.currentUser?.uid && myGlobalCommentsEnabled ? (
              <Pressable style={styles.menuRow} onPress={() => { selection(); if (menuFor) handleToggleComments(menuFor); setMenuFor(null); }}>
                <Text style={[styles.menuText, { color: tc.text }]}>{menuFor?.commentsEnabled !== false ? 'Turn off comments' : 'Turn on comments'}</Text>
              </Pressable>
            ) : null}

            {/* A public author's post has a web page anyone can open (lib/outsideLinks). */}
            {menuFor?.isPublic && !menuFor.feedHidden && !menuFor.complaint ? (
              <Pressable
                style={styles.menuRow}
                onPress={async () => {
                  const p = menuFor;
                  setMenuFor(null);
                  if (!p) return;
                  const res = await sharePostLink(p.id);
                  if (res === 'copied') Alert.alert('Link copied');
                  else if (res === 'private') Alert.alert("Can't share this one", 'Only posts from a public profile have a link.');
                }}
              >
                <Text style={[styles.menuText, { color: tc.text }]}>Share link</Text>
              </Pressable>
            ) : null}

            {menuFor?.authorUid !== auth.currentUser?.uid ? (
              <Pressable style={styles.menuRow} onPress={() => { const p = menuFor; setMenuFor(null); if (p) handleReport(p); }}>
                <Text style={[styles.menuText, { color: tc.text }]}>Report</Text>
              </Pressable>
            ) : null}

            {menuFor?.authorUid !== auth.currentUser?.uid ? (
              <Pressable style={styles.menuRow} onPress={() => { const p = menuFor; setMenuFor(null); if (p) handleBlock(p); }}>
                <Text style={[styles.menuText, { color: tc.text }]}>Block user</Text>
              </Pressable>
            ) : null}

            {menuFor?.authorUid !== auth.currentUser?.uid && (profile as any)?.commentOnCommentNotify ? (
              <Pressable style={styles.menuRow} onPress={() => { selection(); const p = menuFor; setMenuFor(null); if (p) handleToggleSilencePost(p); }}>
                <Text style={[styles.menuText, { color: tc.text }]}>
                  {menuFor && silencedPostIds.has(menuFor.id) ? 'Unsilence comment notifications' : 'Silence comment notifications'}
                </Text>
              </Pressable>
            ) : null}

            <Pressable style={[styles.menuRow, styles.menuCancel, { borderTopColor: tc.border }]} onPress={() => { tap(); setMenuFor(null); }}>
              <Text style={[styles.menuText, { color: tc.text }]}>Cancel</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Personal feed filter (Brian-only for now): hide chosen friends from THIS device's feed
          view. Display preference only, nothing written server-side, friendships untouched. */}
      <Modal visible={filterOpen} animationType="fade" transparent onRequestClose={() => setFilterOpen(false)}>
        <Pressable style={[styles.menuBackdrop, { backgroundColor: tc.backdrop }]} onPress={() => setFilterOpen(false)}>
          <Pressable style={[styles.menuSheet, { backgroundColor: tc.card }]} onPress={(e) => e.stopPropagation()}>
            <Text style={[styles.filterTitle, { color: tc.text }]}>My feed filter</Text>
            <Text style={[styles.filterSub, { color: tc.subtle }]}>
              Hide someone{'’'}s posts from your feed. Only affects what you see, they stay your friend.
            </Text>
            <ScrollView style={{ maxHeight: 380 }}>
              {filterableAuthors.length === 0 ? (
                <Text style={[styles.filterSub, { color: tc.subtle, paddingVertical: 16 }]}>
                  No friend posts loaded yet.
                </Text>
              ) : (
                filterableAuthors.map((a) => {
                  const hidden = hiddenAuthors.has(a.uid);
                  return (
                    <Pressable
                      key={a.uid}
                      onPress={() => toggleHiddenAuthor(a.uid)}
                      style={({ pressed }) => [styles.filterRow, { borderBottomColor: tc.border }, pressed && { opacity: 0.7 }]}
                      accessibilityRole="button"
                      accessibilityLabel={`${a.name}: ${hidden ? 'hidden from your feed, tap to show' : 'shown in your feed, tap to hide'}`}
                    >
                      <Text style={[styles.filterName, { color: hidden ? tc.subtle : tc.text }]} numberOfLines={1}>
                        {a.name}
                      </Text>
                      <Text style={[styles.filterState, { color: hidden ? tc.danger : tc.subtle }]}>
                        {hidden ? 'Hidden' : 'Shown'}
                      </Text>
                    </Pressable>
                  );
                })
              )}
            </ScrollView>
            <Pressable style={[styles.menuRow, styles.menuCancel, { borderTopColor: tc.border }]} onPress={() => { tap(); setFilterOpen(false); }}>
              <Text style={[styles.menuText, { color: tc.text }]}>Done</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Edit Post Modal. Cancel/Save live in a HEADER row so they are always visible above the
          keyboard (the old bottom action row disappeared behind it, leaving no way out), and the
          iOS accessory bar adds a Done key to dismiss the keyboard itself. */}
      <Modal visible={!!editingPost} animationType="slide" transparent onRequestClose={() => setEditingPost(null)}>
        <KeyboardAvoidingView
          style={[styles.editBackdrop, { backgroundColor: tc.backdrop }]}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={[styles.editCard, { backgroundColor: tc.card }]}>
            <View style={styles.editHeaderRow}>
              <Pressable onPress={() => { tap(); Keyboard.dismiss(); setEditingPost(null); }} hitSlop={8} style={styles.editHeaderBtn}>
                <Text style={[styles.editCancelTxt, { color: tc.subtle }]}>Cancel</Text>
              </Pressable>
              <Text style={[styles.editModalTitle, { color: tc.text }]}>Edit Post</Text>
              <Pressable onPress={handleSaveEdit} disabled={editSaving} hitSlop={8} style={[styles.editHeaderBtn, styles.editHeaderBtnRight]}>
                <Text style={[styles.editSaveHeaderTxt, { color: tc.primary }, editSaving && { opacity: 0.6 }]}>
                  {editSaving ? 'Saving…' : 'Save'}
                </Text>
              </Pressable>
            </View>
            <TextInput
              style={[styles.editInput, { backgroundColor: tc.inputBg, borderColor: tc.border, color: tc.text }]}
              placeholder="Title (optional)"
              placeholderTextColor={tc.subtle}
              value={editTitle}
              onChangeText={setEditTitle}
              maxLength={200}
            />
            <TextInput
              style={[styles.editInput, { minHeight: 120, maxHeight: 260, textAlignVertical: 'top', backgroundColor: tc.inputBg, borderColor: tc.border, color: tc.text }]}
              placeholder="What's on your mind?"
              placeholderTextColor={tc.subtle}
              value={editContent}
              onChangeText={setEditContent}
              multiline
              // Same ceiling as create-post (~10k chars): the old 2000 cap could block edits to
              // long posts that were perfectly legal to write.
              maxLength={10000}
            />
            <TextInput
              style={[styles.editInput, { backgroundColor: tc.inputBg, borderColor: tc.border, color: tc.text }]}
              placeholder="Link (optional)"
              placeholderTextColor={tc.subtle}
              value={editUrl}
              onChangeText={setEditUrl}
              autoCapitalize="none"
              keyboardType="url"
              maxLength={500}
            />
            {/* Dismiss-keyboard icon, in flow so it never overlaps an input (the card is centered,
                not keyboard-flush). Replaces the iOS InputAccessoryView Done bar, which renders
                blank on the new architecture. */}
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
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 16 },

  headerCol: {
    paddingHorizontal: SCREEN_PAD, paddingTop: 12, paddingBottom: 8,
    borderBottomWidth: 1, borderBottomColor: '#E5E7EB', backgroundColor: '#fff',
  },
  headerTitle: { fontSize: 18, fontWeight: '800', color: '#111827', textAlign: 'center', marginBottom: 6 },

  toggleBtn: { alignSelf: 'center', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, backgroundColor: '#2F6FED' },
  toggleBtnText: { color: '#fff', fontWeight: '800' },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', minHeight: 34 },
  headerTitleInRow: { marginBottom: 0 },
  headerIcons: { position: 'absolute', right: 0, flexDirection: 'row', alignItems: 'center', gap: 8 },
  headerIconBtn: { width: 34, height: 34, borderRadius: 17, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  fab: {
    position: 'absolute', right: 16, width: 58, height: 58, borderRadius: 29, backgroundColor: '#A855F7',
    alignItems: 'center', justifyContent: 'center',
    shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 6,
  },
  postWhen: { fontSize: 13, marginBottom: 4 },
  readMoreBtn: { alignSelf: 'flex-start', marginBottom: 6 },
  readMoreTxt: { fontSize: 14, fontWeight: '700' },
  headerBtnRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8 },
  newPostBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: '#A855F7' },
  filterBtn: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: 1 },
  filterBtnText: { fontWeight: '800' },
  filterTitle: { fontSize: 16, fontWeight: '800', textAlign: 'center', paddingTop: 10, paddingBottom: 4 },
  filterSub: { fontSize: 13, textAlign: 'center', paddingHorizontal: 16, paddingBottom: 8 },
  filterRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingVertical: 13, paddingHorizontal: 16, borderBottomWidth: StyleSheet.hairlineWidth,
  },
  filterName: { fontSize: 15, fontWeight: '600', flex: 1, marginRight: 12 },
  filterState: { fontSize: 13, fontWeight: '800' },

  list: { padding: SCREEN_PAD, backgroundColor: '#fff' },
  postContainer: { marginBottom: 12, padding: 16, backgroundColor: '#f9f9f9', borderRadius: 8, borderWidth: 1, borderColor: '#eee' },

  postHeaderRow: { flexDirection: 'row', alignItems: 'center' },
  menuBtn: { marginLeft: 'auto', paddingHorizontal: 6, paddingVertical: 4 },
  menuDots: { fontSize: 18, color: '#6b7280' },

  postAuthor: { fontWeight: 'bold', marginBottom: 4, color: '#111827' },
  postAuthorLink: { color: '#2F6FED' },
  complaintTag: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', marginBottom: 4 },
  complaintTagPeppers: { fontSize: 12 },
  complaintTagTxt: { fontSize: 12, fontWeight: '800', color: '#E0452B' },
  postTitle: { fontSize: 16, fontWeight: '700', color: '#111827', marginBottom: 6 },
  postLink: { color: '#2F6FED', textDecorationLine: 'underline', fontWeight: '600' },
  postContent: { marginBottom: 8, color: '#111827', marginTop: 4, fontSize: 15, lineHeight: 22 },
  postFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 },
  postDate: { fontSize: 12, color: '#555' },
  viewCommentsBtn: { paddingVertical: 2 },
  viewCommentsTxt: { fontSize: 13, color: '#2F6FED', fontWeight: '600' },

  loadMoreBtn: {
    backgroundColor: '#2F6FED', borderRadius: 12, paddingVertical: 12,
    marginHorizontal: 32, marginVertical: 16, alignItems: 'center',
  },
  loadMoreTxt: { color: '#fff', fontWeight: '700', fontSize: 15 },
  endTxt: { textAlign: 'center', color: '#9CA3AF', fontSize: 13, paddingVertical: 20 },

  menuBackdrop: { flex: 1, backgroundColor: '#00000066', justifyContent: 'flex-end' },
  menuSheet: { backgroundColor: '#1f2937', paddingHorizontal: 16, paddingTop: 8, paddingBottom: 24, borderTopLeftRadius: 16, borderTopRightRadius: 16 },
  menuRow: { paddingVertical: 14 },
  menuCancel: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#374151' },
  menuText: { color: '#fff', fontSize: 16 },

  // ── empty state ──
  emptyState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    paddingBottom: 40,
  },
  emptyIcon: { fontSize: 48, marginBottom: 12 },
  emptyTitle: { fontSize: 20, fontWeight: '700', color: '#111827', marginBottom: 6 },
  emptyBody: { fontSize: 14, color: '#6B7280', textAlign: 'center', lineHeight: 20, marginBottom: 20 },
  emptyBtn: {
    backgroundColor: '#2F6FED',
    borderRadius: 12,
    paddingHorizontal: 24,
    paddingVertical: 12,
  },
  emptyBtnTxt: { color: '#fff', fontWeight: '700', fontSize: 15 },

  // ── edit post modal ──
  editBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.3)',
    justifyContent: 'center',
    padding: 20,
  },
  editCard: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 20,
    maxHeight: '80%',
  },
  editHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  editHeaderBtn: { minWidth: 60 },
  editHeaderBtnRight: { alignItems: 'flex-end' },
  editSaveHeaderTxt: { fontWeight: '800', fontSize: 16 },
  editModalTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#111827',
    textAlign: 'center',
  },
  editInput: {
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: '#111827',
    marginBottom: 12,
  },
  editCancelTxt: { fontWeight: '700', color: '#6B7280', fontSize: 16 },
  kbDismissBtn: { alignSelf: 'flex-end', marginTop: 10 },
});
