// app/(tabs)/search.tsx
// The Search tab (shown in the nav bar only to people with a public profile).
//
// Content first: with nothing typed it lists TOP public posts, each with its author and a Follow
// button, so you find a post you like and follow the writer from it. Typing searches public posts
// (whole words) and public people (the start of a username or display name).
//
// Everything it orders or matches on is stamped by the server (functions/src/search.ts):
//   Posts.topScore      "Top posts" order. Only posts Search may show carry it (public author, and
//                       not a complaint kept to the author's profile), so one indexed query is the
//                       whole list.
//   Posts.searchTokens  the post's lowercase words. Firestore matches ONE whole word per query, so
//                       the longest typed word goes to the server and the rest are checked here.
//   Posts.likeCount     likes, which feed topScore
//   Profiles.followerCount / displayNameLower
//
// Swipes are the vote: right likes a post, left hides it (lib/postSwipes). A liked post stays in
// the list with a green heart (and is also under "Liked"); a hidden one leaves, and is under the ⋯
// next to the sort buttons. In those two lists the swipe only takes the post back off the list.
// The `public == true` (posts) and `publicProfile == true` (people) filters are what prove the read
// rules, same as the profile screen.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  ActivityIndicator,
  StyleSheet,
  Pressable,
  Modal,
  Alert,
  TextInput,
  RefreshControl,
} from 'react-native';
import { auth, db } from '../../firebase.config';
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
  updateDoc,
  deleteDoc,
  serverTimestamp,
  startAfter,
  type QueryConstraint,
  type DocumentSnapshot,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import BottomBar from '../../components/BottomBar';
import PostComments from '../../components/PostComments';
import LinkPreview from '../../components/LinkPreview';
import PostList from '../../components/PostList';
import LinkifiedText from '../../components/LinkifiedText';
import { CLAMP_LINES, commentLabel, isLong, shortWhen } from '../../lib/postFormat';
import { SCREEN_PAD } from '../../components/ui/layout';
import { commentsOnFor, commentsRowLabel, postCommentsFlag, switchPostComments } from '../../lib/postCommentsSwitch';
import { useAuth } from '../../providers/AuthProvider';
import { useTheme } from '../../providers/ThemeProvider';
import { useOnline } from '../../providers/NetworkProvider';
import { tap, warning, selection } from '../../utils/haptics';
import { followerLabel, matchesRest, splitQueryWords } from '../../lib/publicSearch';
import { loadSwipeList, markSwipeExplained, swipeExplained, writeSwipe, type SwipeKind, type SwipeList } from '../../lib/postSwipes';
import { setPostVisibility, visibilityOf, type PostVisibility } from '../../lib/postVisibility';
import SwipeRow, { type SwipeAction } from '../../components/SwipeRow';
import PostMenu from '../../components/PostMenu';
import EditPostModal from '../../components/EditPostModal';
import { blockAuthor, deletePost, reportPost, sharePost } from '../../lib/postActions';
import { quoteOf, undoPending, usePendingUndo, useUndoOwner } from '../../lib/pendingUndo';
import UndoRow from '../../components/UndoRow';

const PAGE_SIZE = 10; // posts per page
const PEOPLE_MAX = 6; // people rows shown above post results
const MIN_QUERY = 2;  // characters before a search runs

// 'liked' and 'hidden' are my own two lists (newest swipe first), not orderings of everything.
type Sort = 'top' | 'new' | 'liked' | 'hidden';
const SORTS: { key: Sort; label: string }[] = [
  { key: 'top', label: 'Top posts' },
  { key: 'new', label: 'Newest' },
  { key: 'liked', label: 'Liked' },
];
const isSaved = (s: Sort): s is 'liked' | 'hidden' => s === 'liked' || s === 'hidden';

// Liked is green wherever it shows: behind a right swipe and as the heart on a liked post.
const LIKED = '#16A34A';
const SWIPE_HIDE = '#6B7280';
const SWIPE_UNDO = '#475569'; // taking a post back off Liked or Hidden

interface Post {
  id: string;
  authorUid: string;
  content: string;
  title?: string;
  createdAt: Date;
  url?: string;
  commentsEnabled?: boolean;
  complaint?: boolean;
  takeSuggestions?: boolean;
  spice?: number;
  commentCount?: number;
  /** The author's choice (mine to change on my own post). */
  visibility?: PostVisibility;
  /** A swipe here took it off the list showing: only its Undo row is drawn. */
  gone?: boolean;
}

interface Author {
  label: string;      // display name, else username
  username: string;   // slug for the profile route
  commentsEnabled: boolean;
  followerCount: number | null;
  isPublic: boolean;
  /** I am already their friend or friend-of-friend, so there is nothing to follow. */
  inCircle: boolean;
}

// Hoisted to module scope so coming back to the tab reuses resolved profiles.
const moduleAuthors: Record<string, Author> = {};
// Authors who have blocked ME (uid -> true/false). A public post is readable by anyone public, so
// hiding a blocker's posts from the person they blocked has to happen here. The block doc is
// readable by the blocked person by id (see the blocks rule).
const moduleBlockedBy: Record<string, boolean> = {};

function authorFrom(data: any, myUid: string): Author {
  const username = String(data?.username || '').trim();
  return {
    label: String(data?.displayName || '').trim() || username || 'Someone',
    username,
    commentsEnabled: data?.commentsEnabled === true,
    followerCount: typeof data?.followerCount === 'number' ? data.followerCount : null,
    isPublic: data?.publicProfile === true,
    inCircle: Array.isArray(data?.audienceUids) && data.audienceUids.includes(myUid),
  };
}

async function resolveAuthors(uids: string[]): Promise<void> {
  const me = auth.currentUser?.uid ?? '';
  await Promise.allSettled(
    uids.filter((u) => u && !moduleAuthors[u]).map(async (u) => {
      try {
        const snap = await getDoc(doc(db, 'Profiles', u));
        moduleAuthors[u] = authorFrom(snap.exists() ? snap.data() : {}, me);
      } catch {
        moduleAuthors[u] = authorFrom({}, me);
      }
    })
  );
}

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

function toDate(rawTs: any): Date {
  if (!rawTs) return new Date();
  if (typeof rawTs?.toDate === 'function') return rawTs.toDate();
  if (rawTs instanceof Date) return rawTs;
  if (typeof rawTs === 'number') return new Date(rawTs);
  return new Date();
}

function buildPost(d: DocumentSnapshot): Post {
  const data = d.data() as any;
  return {
    id: d.id,
    authorUid: String(data.author ?? ''),
    content: data.content ?? '',
    title: data.title ?? '',
    createdAt: toDate(data.timestampServer ?? data.timestamp ?? data.createdAt),
    url: data.url ?? data.link ?? data.href ?? undefined,
    commentsEnabled: postCommentsFlag(data),
    complaint: data.complaint === true,
    takeSuggestions: data.takeSuggestions === true,
    spice: typeof data.spice === 'number' ? data.spice : undefined,
    commentCount: typeof data.commentCount === 'number' ? data.commentCount : undefined,
    visibility: visibilityOf(data),
  };
}

type Words = { key: string | null; rest: string[] };

/**
 * One page of public posts: top, newest, or (when `words.key` is set) posts containing that word.
 * Some of what comes back is not shown (a complaint kept to its author's profile, an author who
 * blocked me, a post missing one of the other typed words), and a page made only of those would
 * look like "nothing here" above a Load more button. So it keeps reading until there is something
 * to show, the list ends, or a sane cap is hit. `skip` is the posts I already swiped away.
 */
async function loadPage(
  sortBy: Sort,
  words: Words,
  after: QueryDocumentSnapshot | null,
  seenIds: Set<string>,
  skip: (postId: string) => boolean,
): Promise<{ posts: Post[]; last: QueryDocumentSnapshot | null; exhausted: boolean }> {
  const order: QueryConstraint[] = words.key
    ? [where('searchTokens', 'array-contains', words.key), orderBy('topScore', 'desc')]
    : sortBy === 'top'
      ? [orderBy('topScore', 'desc')]
      : [orderBy('timestamp', 'desc')];
  const page: Post[] = [];
  let cursor = after;
  let exhausted = false;
  for (let round = 0; round < 12 && page.length === 0 && !exhausted; round++) {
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
    const fresh = snap.docs.filter((d) => {
      if (seenIds.has(d.id)) return false;
      seenIds.add(d.id);
      if (skip(d.id)) return false;
      const data = d.data() as any;
      // "Newest" orders on timestamp, which profile-only complaints also carry; they never show here.
      if (data.feedHidden === true) return false;
      return matchesRest(words.rest, data.searchTokens, data.title ?? '', data.content ?? '');
    }).map(buildPost);
    const uids = Array.from(new Set(fresh.map((p) => p.authorUid)));
    await Promise.all([resolveAuthors(uids), resolveBlockedBy(uids)]);
    page.push(...fresh.filter((p) => !moduleBlockedBy[p.authorUid]));
  }
  return { posts: page, last: cursor, exhausted };
}

/**
 * One page of my Liked or Hidden list: the posts behind the next few ids. A post that is gone, or
 * that its author has since taken out of public, is passed over, so this reads on until there is
 * something to show or the ids run out.
 */
async function loadSavedPage(ids: string[], from: number): Promise<{ posts: Post[]; next: number }> {
  const me = auth.currentUser?.uid ?? '';
  const page: Post[] = [];
  let pos = from;
  while (page.length === 0 && pos < ids.length) {
    const slice = ids.slice(pos, pos + PAGE_SIZE);
    pos += slice.length;
    const snaps = await Promise.all(slice.map((id) => getDoc(doc(db, 'Posts', id)).catch(() => null)));
    const fresh = snaps
      .filter((s): s is DocumentSnapshot => {
        if (!s || !s.exists()) return false;
        const data = s.data() as any;
        return data.feedHidden !== true && (data.public === true || data.author === me);
      })
      .map(buildPost);
    const uids = Array.from(new Set(fresh.map((p) => p.authorUid)));
    await Promise.all([resolveAuthors(uids), resolveBlockedBy(uids)]);
    page.push(...fresh.filter((p) => !moduleBlockedBy[p.authorUid]));
  }
  return { posts: page, next: pos };
}

/** Public people whose username or display name STARTS with what was typed. */
async function searchPeople(text: string): Promise<string[]> {
  const me = auth.currentUser?.uid ?? '';
  const q = text.trim().toLowerCase().replace(/^@+/, '');
  if (q.length < MIN_QUERY) return [];
  const byField = (field: 'usernameLower' | 'displayNameLower') =>
    getDocs(query(
      collection(db, 'Profiles'),
      where('publicProfile', '==', true),
      where(field, '>=', q),
      where(field, '<=', q + ''),
      orderBy(field),
      limit(PEOPLE_MAX)
    )).then((s) => s.docs).catch(() => [] as QueryDocumentSnapshot[]);
  const [byUser, byName] = await Promise.all([byField('usernameLower'), byField('displayNameLower')]);
  const uids: string[] = [];
  for (const d of [...byUser, ...byName]) {
    if (d.id === me || uids.includes(d.id)) continue;
    moduleAuthors[d.id] = authorFrom(d.data(), me); // fresher than whatever was cached
    uids.push(d.id);
  }
  await resolveBlockedBy(uids);
  return uids.filter((u) => !moduleBlockedBy[u]).slice(0, PEOPLE_MAX);
}

export default function Search() {
  const { colors: tc } = useTheme();
  const online = useOnline();
  const { profile } = useAuth();
  const router = useRouter();
  const me = auth.currentUser?.uid ?? '';

  const [text, setText] = useState('');
  const [queryText, setQueryText] = useState(''); // debounced, trimmed
  const [sort, setSort] = useState<Sort>('top');

  const [posts, setPosts] = useState<Post[]>([]);
  const [people, setPeople] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const cursorRef = useRef<QueryDocumentSnapshot | null>(null);
  const seenIdsRef = useRef<Set<string>>(new Set());
  // Each new list (sort, query, refresh) gets a number; a slower, older load is dropped.
  const runRef = useRef(0);
  // "Top posts" needs the server's score on the posts. Until that is deployed and backfilled the
  // list would be empty, so it falls back to Newest once.
  const fellBackRef = useRef(false);

  // My swipes: post id -> when. null until both lists are read, and nothing loads before that, or
  // a post I already liked or hid would flash back in.
  const [liked, setLiked] = useState<SwipeList | null>(null);
  const [hidden, setHidden] = useState<SwipeList | null>(null);
  const likedRef = useRef<SwipeList>(new Map());
  const hiddenRef = useRef<SwipeList>(new Map());
  likedRef.current = liked ?? likedRef.current;
  hiddenRef.current = hidden ?? hiddenRef.current;
  const swipesReady = liked !== null && hidden !== null;
  // Every swipe can be undone until I leave the tab (or open a new list), one Undo per post, in
  // its place (Brian, 2026-12-06). `label` says what it did; prev* is where the post was before
  // my first swipe on it here, so Undo puts it back to how I found it.
  type UndoEntry = { post: Post; label: string; prevLiked: number | null; prevHidden: number | null };
  const [undo, setUndo] = useState<ReadonlyMap<string, UndoEntry>>(new Map());
  const undoOwner = useUndoOwner();
  const pendingUndo = usePendingUndo();
  useFocusEffect(useCallback(() => () => setUndo(new Map()), []));
  // Liked / Hidden page through a fixed list of ids.
  const savedIdsRef = useRef<string[]>([]);
  const savedPosRef = useRef(0);
  const [listMenuOpen, setListMenuOpen] = useState(false);

  const [selectedPost, setSelectedPost] = useState<Post | null>(null);
  // A tap on the post opens on the post; a tap on its comment count opens on the comments.
  const [openOn, setOpenOn] = useState<'post' | 'comments'>('post');
  const [menuFor, setMenuFor] = useState<Post | null>(null);
  const [editingPost, setEditingPost] = useState<Post | null>(null);
  // Long posts opened in place with "Read more" (this visit only).
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [blockedUids, setBlockedUids] = useState<Set<string>>(new Set());

  // Who I follow (one query; the rule allows reading follows where I am the follower).
  const [following, setFollowing] = useState<Set<string> | null>(null);
  const [followBusy, setFollowBusy] = useState<Set<string>>(new Set());
  // Follower counts move with my own taps before the server recount lands.
  const [countDelta, setCountDelta] = useState<Record<string, number>>({});

  const searching = queryText.length >= MIN_QUERY;
  // '' until there is enough to search on, so typing one letter does not reload the top list.
  const activeQuery = searching ? queryText : '';
  const words = useMemo<Words>(
    () => (activeQuery ? splitQueryWords(activeQuery) : { key: null, rest: [] }),
    [activeQuery]
  );

  // ── debounce typing ─────────────────────────────────────────────────────────
  useEffect(() => {
    const t = setTimeout(() => setQueryText(text.trim()), 350);
    return () => clearTimeout(t);
  }, [text]);

  // ── my block list ───────────────────────────────────────────────────────────
  useEffect(() => {
    if (!me) return;
    return onSnapshot(collection(db, 'users', me, 'blocks'), (snap) => {
      const s = new Set<string>();
      snap.forEach((d) => s.add(d.id));
      setBlockedUids(s);
    }, () => {});
  }, [me]);

  // ── my liked and hidden posts ───────────────────────────────────────────────
  useEffect(() => {
    if (!me) return;
    let live = true;
    Promise.all([
      loadSwipeList(me, 'like').catch(() => new Map() as SwipeList),
      loadSwipeList(me, 'hide').catch(() => new Map() as SwipeList),
    ]).then(([l, h]) => { if (live) { setLiked(l); setHidden(h); } });
    return () => { live = false; };
  }, [me]);

  // ── who I follow ────────────────────────────────────────────────────────────
  // Live: Search is a tab that stays mounted, so a follow made on a profile has to show here too.
  useEffect(() => {
    if (!me) return;
    return onSnapshot(
      query(collection(db, 'Follows'), where('followerUid', '==', me)),
      (snap) => setFollowing(new Set(snap.docs.map((d) => String((d.data() as any)?.followeeUid || '')).filter(Boolean))),
      () => setFollowing(new Set()),
    );
  }, [me]);

  // ── first page for the current sort / query ─────────────────────────────────
  const loadFirst = useCallback(async (sortBy: Sort, w: Words, q: string) => {
    const isSearch = q.length > 0;
    const run = ++runRef.current;
    let swapped = false;
    cursorRef.current = null;
    setLoadFailed(false);
    seenIdsRef.current = new Set();
    // A new list: the Undo rows go (the swipes were saved when made).
    setUndo(new Map());
    try {
      if (!isSearch && isSaved(sortBy)) {
        const list = sortBy === 'liked' ? likedRef.current : hiddenRef.current;
        savedIdsRef.current = Array.from(list.entries()).sort((a, b) => b[1] - a[1]).map(([id]) => id);
        const r = await loadSavedPage(savedIdsRef.current, 0);
        if (run !== runRef.current) return;
        savedPosRef.current = r.next;
        setPosts(r.posts);
        setPeople([]);
        setHasMore(r.next < savedIdsRef.current.length);
        return;
      }
      // Hidden posts never come back. Liked ones stay, marked.
      const skip = (id: string) => hiddenRef.current.has(id);
      // Typed text with no usable word (punctuation only) has no post results.
      const postsPromise = isSearch && !w.key
        ? Promise.resolve({ posts: [] as Post[], last: null, exhausted: true })
        : loadPage(sortBy, w, null, seenIdsRef.current, skip);
      const [r, ppl] = await Promise.all([postsPromise, isSearch ? searchPeople(q) : Promise.resolve([])]);
      if (run !== runRef.current) return;
      // (Someone who has swiped can empty the top list for real: that is not the missing score.)
      if (!isSearch && sortBy === 'top' && r.posts.length === 0 && !fellBackRef.current && likedRef.current.size + hiddenRef.current.size === 0) {
        fellBackRef.current = true;
        swapped = true; // stay in the loading state: the effect re-runs this with Newest
        setSort('new');
        return;
      }
      cursorRef.current = r.last;
      setPosts(r.posts);
      setPeople(ppl);
      setHasMore(!r.exhausted);
    } catch (err) {
      if (run !== runRef.current) return;
      if (__DEV__) console.warn('Search load failed:', err);
      setLoadFailed(true);
      setPosts([]);
      setPeople([]);
      setHasMore(false);
    } finally {
      if (run === runRef.current && !swapped) { setLoading(false); setRefreshing(false); }
    }
  }, []);

  useEffect(() => {
    if (!swipesReady) return;
    setLoading(true);
    loadFirst(sort, words, activeQuery);
  }, [sort, words, activeQuery, loadFirst, swipesReady]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    for (const k of Object.keys(moduleAuthors)) delete moduleAuthors[k]; // fresh names and counts
    setCountDelta({});
    loadFirst(sort, words, activeQuery);
  }, [sort, words, activeQuery, loadFirst]);

  const loadMore = useCallback(async () => {
    if (loadingMore || !hasMore) return;
    const run = runRef.current;
    setLoadingMore(true);
    try {
      if (!words.key && isSaved(sort)) {
        const r = await loadSavedPage(savedIdsRef.current, savedPosRef.current);
        if (run !== runRef.current) return;
        savedPosRef.current = r.next;
        setPosts((prev) => [...prev, ...r.posts]);
        setHasMore(r.next < savedIdsRef.current.length);
        return;
      }
      const skip = (id: string) => hiddenRef.current.has(id);
      const r = await loadPage(sort, words, cursorRef.current, seenIdsRef.current, skip);
      if (run !== runRef.current) return;
      cursorRef.current = r.last;
      setPosts((prev) => [...prev, ...r.posts]);
      setHasMore(!r.exhausted);
    } catch (err) {
      if (__DEV__) console.warn('Search load more failed:', err);
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, hasMore, sort, words]);

  // ── follow / unfollow ───────────────────────────────────────────────────────
  // Same rule as the profile screen: only between two public profiles, and not for someone who is
  // already a friend (their posts are in my feed anyway).
  const canFollow = useCallback((uid: string): boolean => {
    const a = moduleAuthors[uid];
    return !!me && uid !== me && profile?.publicProfile === true && following !== null && !!a && a.isPublic && !a.inCircle;
  }, [me, profile?.publicProfile, following]);

  const toggleFollow = useCallback(async (uid: string) => {
    if (!me || !following || followBusy.has(uid)) return;
    selection();
    const next = !following.has(uid);
    const ref = doc(db, 'Follows', `${me}_${uid}`);
    const mark = (on: boolean) => setFollowing((prev) => {
      const s = new Set(prev ?? []);
      if (on) s.add(uid); else s.delete(uid);
      return s;
    });
    const busy = (on: boolean) => setFollowBusy((prev) => {
      const s = new Set(prev);
      if (on) s.add(uid); else s.delete(uid);
      return s;
    });
    busy(true);
    mark(next);
    try {
      if (next) await setDoc(ref, { followerUid: me, followeeUid: uid, createdAt: serverTimestamp() });
      else await deleteDoc(ref);
      setCountDelta((prev) => ({ ...prev, [uid]: (prev[uid] ?? 0) + (next ? 1 : -1) }));
    } catch (e: any) {
      mark(!next);
      Alert.alert(next ? "Couldn't follow" : "Couldn't unfollow", e?.code === 'permission-denied' ? 'This profile is not open to follows right now.' : 'Try again in a moment.');
    } finally {
      busy(false);
    }
  }, [me, following, followBusy]);

  const followersOf = (uid: string): string | null => {
    const base = moduleAuthors[uid]?.followerCount;
    if (typeof base !== 'number') return null;
    const n = Math.max(0, base + (countDelta[uid] ?? 0));
    return n > 0 ? followerLabel(n) : null;
  };

  const renderFollow = (uid: string) => {
    if (!canFollow(uid)) return null;
    const on = following?.has(uid) === true;
    const isBusy = followBusy.has(uid);
    const name = moduleAuthors[uid]?.label ?? '';
    return (
      <Pressable
        onPress={() => toggleFollow(uid)}
        disabled={isBusy}
        hitSlop={6}
        style={({ pressed }) => [
          styles.followBtn,
          on
            ? { backgroundColor: tc.inputBg, borderColor: tc.border }
            : { backgroundColor: tc.primary, borderColor: tc.primary },
          pressed && { opacity: 0.85 },
        ]}
        accessibilityRole="button"
        accessibilityLabel={on ? `Unfollow ${name}` : `Follow ${name}`}
      >
        {isBusy
          ? <ActivityIndicator size="small" color={on ? tc.text : '#fff'} />
          : <Text style={[styles.followTxt, { color: on ? tc.text : '#fff' }]}>{on ? 'Following' : 'Follow'}</Text>}
      </Pressable>
    );
  };

  // ── report / block (same as the feed) ───────────────────────────────────────


  // ── like / hide (the swipes) ────────────────────────────────────────────────
  // Sets one post's place on both lists at once (a post is liked, hidden, or neither), on screen
  // and saved right away. Undo just sets it back the same way.
  const putSwipe = useCallback((postId: string, likedAt: number | null, hiddenAt: number | null) => {
    const prevLiked = likedRef.current.get(postId) ?? null;
    const prevHidden = hiddenRef.current.get(postId) ?? null;
    const set = (list: SwipeList | null, at: number | null) => {
      const m = new Map(list ?? []);
      if (at === null) m.delete(postId); else m.set(postId, at);
      return m;
    };
    setLiked((prev) => set(prev, likedAt));
    setHidden((prev) => set(prev, hiddenAt));
    if (!me) return;
    (async () => {
      if (prevLiked !== likedAt) await writeSwipe(me, 'like', postId, likedAt);
      if (prevHidden !== hiddenAt) await writeSwipe(me, 'hide', postId, hiddenAt);
    })().catch(() => Alert.alert("That didn't save", 'Check your connection and try again.'));
  }, [me]);

  // One swipe (or menu row): where the post lands on my two lists, and the word for the Undo row.
  const undoRef = useRef(undo);
  undoRef.current = undo;
  const act = useCallback((p: Post, likedAt: number | null, hiddenAt: number | null, label: string) => {
    selection();
    const was = undoRef.current.get(p.id);
    const prevLiked = was ? was.prevLiked : likedRef.current.get(p.id) ?? null;
    const prevHidden = was ? was.prevHidden : hiddenRef.current.get(p.id) ?? null;
    const text = `${label} ${quoteOf(p.title || p.content, 'post')}`;
    setUndo((prev) => new Map(prev).set(p.id, { post: p, label: text, prevLiked, prevHidden }));
    putSwipe(p.id, likedAt, hiddenAt);
  }, [putSwipe]);

  // Like and hide. The first of each asks, and says where the post goes. A liked post stays where
  // it is, so its row is put back; a hidden one is replaced by its Undo row.
  const onSwipe = useCallback(async (p: Post, kind: SwipeKind, reset: () => void) => {
    if (!me) { reset(); return; }
    const go = () => {
      if (kind === 'like') { act(p, Date.now(), null, 'Liked'); reset(); }
      else act(p, null, Date.now(), 'Hidden');
    };
    if (await swipeExplained(me, kind)) { go(); return; }
    const first = () => { markSwipeExplained(me, kind); go(); };
    if (kind === 'like') {
      Alert.alert('Like this post?', 'Swiping right likes a post. Your liked posts are under Liked, next to Newest.', [
        { text: 'Cancel', style: 'cancel', onPress: reset },
        { text: 'Like', onPress: first },
      ], { cancelable: true, onDismiss: reset });
    } else {
      Alert.alert('Hide this post?', 'Swiping left hides a post from your Search. Hidden posts are under the ⋯ next to Liked.', [
        { text: 'Cancel', style: 'cancel', onPress: reset },
        { text: 'Hide', onPress: first },
      ], { cancelable: true, onDismiss: reset });
    }
  }, [me, act]);

  const undoSwipe = useCallback((postId: string) => {
    const u = undo.get(postId);
    if (!u) return;
    tap();
    putSwipe(postId, u.prevLiked, u.prevHidden);
    setUndo((prev) => { const m = new Map(prev); m.delete(postId); return m; });
  }, [undo, putSwipe]);

  // My own post, from its menu here: comments on or off (one row that says which way it goes).
  const handleToggleComments = useCallback(async (p: Post) => {
    const next = await switchPostComments(p.id, commentsOnFor(p.commentsEnabled, profile?.commentsEnabled));
    if (next === null) return;
    setPosts((prev) => prev.map((x) => x.id === p.id ? { ...x, commentsEnabled: next } : x));
  }, [profile?.commentsEnabled]);

  // My own post, from its menu here. Anything but Public takes it out of Search.
  const handleSetVisibility = useCallback(async (p: Post, next: PostVisibility) => {
    try {
      await setPostVisibility(p.id, next);
      setPosts((prev) => next === 'public' ? prev.map((x) => x.id === p.id ? { ...x, visibility: next } : x) : prev.filter((x) => x.id !== p.id));
    } catch (e: any) { Alert.alert('Failed', e?.message ?? 'Try again.'); }
  }, []);

  // What this list holds: Liked and Hidden are my two lists, everything else leaves out only what
  // I hid. A post a swipe here took off this list stays as its Undo row.
  const shownPosts = useMemo(() => {
    const l = liked ?? new Map();
    const h = hidden ?? new Map();
    const belongs = (id: string) =>
      !searching && sort === 'liked' ? l.has(id)
      : !searching && sort === 'hidden' ? h.has(id)
      : !h.has(id);
    return posts
      .filter((p) => !blockedUids.has(p.authorUid) && (belongs(p.id) || undo.has(p.id)))
      .map((p) => (belongs(p.id) ? p : { ...p, gone: true }));
  }, [posts, blockedUids, liked, hidden, sort, searching, undo]);
  const shownPeople = useMemo(() => people.filter((u) => !blockedUids.has(u)), [people, blockedUids]);

  const openProfile = (uid: string) => {
    const slug = moduleAuthors[uid]?.username;
    if (!slug) return;
    tap();
    router.push(`/profile/${slug}`);
  };

  const postsListRef = useRef<FlatList<Post>>(null);
  const renderPost = ({ item }: { item: Post }) => {
    // Deleted while on this screen: its Undo row, in its place (lib/pendingUndo).
    const held = pendingUndo.get(`post:${item.id}`);
    if (held) {
      return (
        <UndoRow
          label={held.label}
          onUndo={() => undoPending(`post:${item.id}`)}
          style={[styles.undoRow, { backgroundColor: tc.postBg, borderColor: tc.border }]}
        />
      );
    }
    const swipeUndo = undo.get(item.id);
    const undoBtn = swipeUndo ? (
      <Pressable
        onPress={() => undoSwipe(item.id)}
        hitSlop={8}
        style={({ pressed }) => [styles.undoBtn, { backgroundColor: tc.inputBg, borderColor: tc.border }, pressed && { opacity: 0.8 }]}
        accessibilityRole="button"
        accessibilityLabel={`Undo: ${swipeUndo.label}`}
      >
        <Ionicons name="arrow-undo" size={16} color={tc.text} />
        <Text style={[styles.undoTxt, { color: tc.text }]}>Undo</Text>
      </Pressable>
    ) : null;
    if (item.gone) {
      return (
        <UndoRow
          label={swipeUndo?.label ?? ''}
          onUndo={() => undoSwipe(item.id)}
          style={[styles.undoRow, { backgroundColor: tc.postBg, borderColor: tc.border }]}
        />
      );
    }
    const mine = item.authorUid === me;
    const isLiked = liked?.has(item.id) === true;
    const isHidden = hidden?.has(item.id) === true;
    const author = moduleAuthors[item.authorUid];
    const commentsVisible = commentsOnFor(item.commentsEnabled, author?.commentsEnabled);
    const openThread = () => { tap(); setOpenOn('post'); setSelectedPost(item); };
    const openComments = () => { tap(); setOpenOn('comments'); setSelectedPost(item); };
    const followers = followersOf(item.authorUid);
    // Liked list: left only, and it just takes the like back. Hidden list: right only, and it just
    // unhides. Everywhere else right likes (once) and left hides.
    const list = searching ? 'browse' : sort;
    const right: SwipeAction | undefined =
      list === 'liked' ? undefined
      : list === 'hidden' ? { label: 'Unhide', icon: 'eye', color: SWIPE_UNDO, run: () => act(item, likedRef.current.get(item.id) ?? null, null, 'Unhidden') }
      : isLiked ? undefined
      : { label: 'Like', icon: 'heart', color: LIKED, run: (reset) => onSwipe(item, 'like', reset) };
    const left: SwipeAction | undefined =
      list === 'hidden' ? undefined
      : list === 'liked' ? { label: 'Unlike', icon: 'heart-dislike', color: SWIPE_UNDO, run: () => act(item, null, null, 'Unliked') }
      : { label: 'Hide', icon: 'eye-off', color: SWIPE_HIDE, run: (reset) => onSwipe(item, 'hide', reset) };
    return (
      <SwipeRow style={styles.swipeWrap} right={right} left={left}>
      {/* The whole card opens the post, as in the feed; the author, Follow and the menu dots
          still win their own taps. */}
      <Pressable
        onPress={openThread}
        style={({ pressed }) => [
          styles.postContainer,
          { backgroundColor: tc.postBg, borderColor: tc.border },
          pressed && { opacity: 0.94 },
        ]}
      >
        <View style={styles.postHeaderRow}>
          <Pressable style={styles.authorCol} onPress={() => openProfile(item.authorUid)} disabled={!author?.username}>
            <Text style={[styles.postAuthor, { color: author?.username ? tc.linkText : tc.text }]} numberOfLines={1} ellipsizeMode="tail">
              {author?.label ?? 'Someone'}
            </Text>
            <Text style={[styles.followers, { color: tc.subtle }]} accessibilityLabel={item.createdAt.toLocaleString()}>
              {shortWhen(item.createdAt)}{followers ? ` · ${followers}` : ''}
            </Text>
          </Pressable>
          {renderFollow(item.authorUid)}
          {isLiked ? <Ionicons name="heart" size={18} color={LIKED} accessibilityLabel="You liked this" /> : null}
          <Pressable
            onPress={() => { tap(); setMenuFor(item); }}
            hitSlop={10}
            style={styles.menuBtn}
            accessibilityRole="button"
            accessibilityLabel="Post options"
            accessibilityHint={mine ? 'Comments and who sees this post' : 'Report or block'}
          >
            <Text style={[styles.menuDots, { color: tc.subtle }]}>⋯</Text>
          </Pressable>
        </View>

        {item.complaint ? (
          <View style={styles.complaintTag} accessibilityLabel={`Complaint, ${Math.max(1, Math.min(4, item.spice ?? 1))} peppers`}>
            <Text style={styles.complaintTagPeppers}>{'🌶️'.repeat(Math.max(1, Math.min(4, item.spice ?? 1)))}</Text>
            <Text style={styles.complaintTagTxt}>Complaint</Text>
          </View>
        ) : null}
        {item.title ? (
          <Text style={[styles.postTitle, { color: tc.text }]} numberOfLines={2}>{item.title}</Text>
        ) : null}

        {item.url ? <LinkPreview url={item.url} /> : null}

        {/* Same list treatment as the Feed (lib/postFormat): long posts open in place. */}
        {item.content ? (
        <LinkifiedText
          text={item.content}
          style={[styles.postContent, { color: tc.text }]}
          linkColor={tc.linkText}
          // Selectable text takes the touch on iOS, so a tap on the words never reached the card.
          // The words can be selected in the opened post instead.
          selectable={false}
          numberOfLines={isLong(item.content) && !expanded.has(item.id) ? CLAMP_LINES : undefined}
        />
        ) : null}
        {isLong(item.content) && !expanded.has(item.id) ? (
          <Pressable onPress={() => { tap(); setExpanded((prev) => new Set(prev).add(item.id)); }} hitSlop={8} style={styles.readMoreBtn} accessibilityRole="button">
            <Text style={[styles.readMoreTxt, { color: tc.linkText }]}>Read more</Text>
          </Pressable>
        ) : null}

        <PostList
          url={item.url}
          authorUid={item.authorUid}
          postId={item.id}
          takeSuggestions={item.takeSuggestions}
          onCollapse={() => postsListRef.current?.scrollToItem({ item, viewPosition: 0, animated: true })}
        />

        <View style={styles.postFooter}>
          {commentsVisible ? (
            <Pressable onPress={openComments} hitSlop={8} style={({ pressed }) => [styles.viewCommentsBtn, pressed && { opacity: 0.7 }]}>
              <Text style={[styles.viewCommentsTxt, { color: tc.linkText }]}>
                💬 {commentLabel(item.commentCount)}
              </Text>
            </Pressable>
          ) : <View />}
          {/* Just liked: the post stays, and the way to take it back sits on it. */}
          {undoBtn}
        </View>
      </Pressable>
      </SwipeRow>
    );
  };

  const listHeader = searching ? (
    <View>
      {shownPeople.length > 0 ? (
        <View style={styles.peopleBlock}>
          <Text style={[styles.sectionLabel, { color: tc.subtle }]}>People</Text>
          {shownPeople.map((uid) => {
            const a = moduleAuthors[uid];
            const followers = followersOf(uid);
            return (
              <View key={uid} style={[styles.personRow, { backgroundColor: tc.postBg, borderColor: tc.border }]}>
                <Pressable style={styles.authorCol} onPress={() => openProfile(uid)} disabled={!a?.username}>
                  <Text style={[styles.personName, { color: tc.text }]} numberOfLines={1} ellipsizeMode="tail">{a?.label ?? 'Someone'}</Text>
                  <Text style={[styles.followers, { color: tc.subtle }]} numberOfLines={1} ellipsizeMode="tail">
                    {a?.username ? `@${a.username}` : ''}{a?.username && followers ? ' · ' : ''}{followers ?? ''}
                  </Text>
                </Pressable>
                {renderFollow(uid)}
              </View>
            );
          })}
        </View>
      ) : null}
      <Text style={[styles.sectionLabel, { color: tc.subtle }]}>Posts</Text>
    </View>
  ) : sort === 'hidden' ? (
    <Text style={[styles.sectionLabel, { color: tc.subtle }]}>Hidden posts</Text>
  ) : null;

  return (
    <>
      <SafeAreaView style={{ flex: 1, backgroundColor: tc.bg }} edges={['top', 'left', 'right']}>
        {/* Fixed above the list (not a list header) so the input keeps focus while results change. */}
        <View style={[styles.headerCol, { backgroundColor: tc.card, borderBottomColor: tc.border }]}>
          <Text style={[styles.headerTitle, { color: tc.text }]}>Search</Text>
          <View style={[styles.inputWrap, { backgroundColor: tc.inputBg, borderColor: tc.border }]}>
            <Ionicons name="search" size={16} color={tc.subtle} />
            <TextInput
              style={[styles.input, { color: tc.text }]}
              placeholder="Search posts and people"
              placeholderTextColor={tc.subtle}
              value={text}
              onChangeText={setText}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              maxLength={80}
              accessibilityLabel="Search posts and people"
            />
            {text.length > 0 ? (
              <Pressable
                onPress={() => { tap(); setText(''); setQueryText(''); }}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel="Clear search"
              >
                <Ionicons name="close-circle" size={18} color={tc.subtle} />
              </Pressable>
            ) : null}
          </View>
          {!searching ? (
            <View style={styles.headerBtnRow} accessibilityRole="radiogroup">
              {SORTS.map((o) => {
                const on = sort === o.key;
                return (
                  <Pressable
                    key={o.key}
                    onPress={() => {
                      if (on) return;
                      selection();
                      fellBackRef.current = true; // a sort picked by hand is never swapped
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
                    accessibilityLabel={o.label}
                  >
                    <Text style={[styles.filterBtnText, { color: on ? '#fff' : tc.subtle }]}>{o.label}</Text>
                  </Pressable>
                );
              })}
              <Pressable
                onPress={() => { tap(); setListMenuOpen(true); }}
                hitSlop={8}
                style={({ pressed }) => [
                  styles.filterBtn,
                  { borderColor: sort === 'hidden' ? tc.primary : tc.border, backgroundColor: sort === 'hidden' ? tc.primary : tc.inputBg },
                  pressed && { opacity: 0.85 },
                ]}
                accessibilityRole="button"
                accessibilityLabel="More lists"
              >
                <Ionicons name="ellipsis-horizontal" size={16} color={sort === 'hidden' ? '#fff' : tc.subtle} />
              </Pressable>
            </View>
          ) : null}
        </View>

        <FlatList
          ref={postsListRef}
          style={{ flex: 1, backgroundColor: tc.bg }}
          data={loading ? [] : shownPosts}
          keyExtractor={(item) => item.id}
          // Follow taps and typing change what a card shows without changing the post itself.
          extraData={[following, followBusy, countDelta, people, liked, hidden, undo, pendingUndo]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={tc.primary} colors={[tc.primary]} />
          }
          contentContainerStyle={[styles.list, { paddingBottom: 100, flexGrow: 1, backgroundColor: tc.bg }]}
          ListHeaderComponent={loading ? null : listHeader}
          ListEmptyComponent={
            loading ? (
              <View style={styles.emptyState}><ActivityIndicator color={tc.primary} /></View>
            ) : !online ? (
              <View style={styles.emptyState}>
                <Text style={[styles.emptyTitle, { color: tc.text }]}>No internet connection</Text>
                <Text style={[styles.emptyBody, { color: tc.subtle }]}>
                  Can{'’'}t search right now. Check your connection and try again.
                </Text>
              </View>
            ) : loadFailed ? (
              <View style={styles.emptyState}>
                <Text style={[styles.emptyTitle, { color: tc.text }]}>Couldn{'’'}t load posts</Text>
                <Pressable onPress={() => { tap(); loadFirst(sort, words, activeQuery); }} hitSlop={8} style={{ marginTop: 12, minHeight: 44, justifyContent: 'center', paddingHorizontal: 16 }} accessibilityRole="button">
                  <Text style={{ color: tc.linkText, fontWeight: '700', fontSize: 16 }}>Try again</Text>
                </Pressable>
              </View>
            ) : searching ? (
              <View style={styles.emptyState}>
                <Text style={[styles.emptyTitle, { color: tc.text }]}>No posts found</Text>
                <Text style={[styles.emptyBody, { color: tc.subtle }]}>
                  Post search matches whole words. Try a different word.
                </Text>
              </View>
            ) : isSaved(sort) ? (
              <View style={styles.emptyState}>
                <Text style={[styles.emptyTitle, { color: tc.text }]}>{sort === 'liked' ? 'No liked posts' : 'No hidden posts'}</Text>
                <Text style={[styles.emptyBody, { color: tc.subtle }]}>
                  {sort === 'liked' ? 'Swipe a post to the right to like it.' : 'Swipe a post to the left to hide it.'}
                </Text>
              </View>
            ) : (
              <View style={styles.emptyState}>
                <Text style={[styles.emptyTitle, { color: tc.text }]}>No public posts yet</Text>
                <Text style={[styles.emptyBody, { color: tc.subtle }]}>
                  Posts from people with a public profile show up here.
                </Text>
              </View>
            )
          }
          renderItem={renderPost}
          ListFooterComponent={
            loading || shownPosts.length === 0 ? null : hasMore ? (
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
        <BottomBar />
      </SafeAreaView>

      {/* Comments */}
      <Modal visible={!!selectedPost} animationType="fade" transparent onRequestClose={() => setSelectedPost(null)}>
        {selectedPost && (
          <PostComments
            post={{ ...selectedPost, authorUsername: moduleAuthors[selectedPost.authorUid]?.label ?? 'Someone' }}
            openOn={openOn}
            onClose={() => setSelectedPost(null)}
            onOpenProfile={moduleAuthors[selectedPost.authorUid]?.username ? () => { const uid = selectedPost.authorUid; setSelectedPost(null); openProfile(uid); } : undefined}
          />
        )}
      </Modal>

      {/* Post menu */}
      {/* A post's ⋯: the same rows on every screen (components/PostMenu); Unlike / Unhide are
          Search's own and come first. */}
      {(() => {
        const p = menuFor;
        const mine = !!p && p.authorUid === me;
        const actPost = p ? { id: p.id, authorUid: p.authorUid, authorName: moduleAuthors[p.authorUid]?.label ?? null, title: p.title, content: p.content, url: p.url } : null;
        const top = !p ? [] : liked?.has(p.id)
          ? [{ label: 'Unlike', onPress: () => act(p, null, null, 'Unliked') }]
          : hidden?.has(p.id)
            ? [
                { label: 'Unhide', onPress: () => act(p, null, null, 'Unhidden') },
                { label: 'Unhide and like', onPress: () => act(p, Date.now(), null, 'Liked') },
              ]
            : [];
        return (
          <PostMenu
            visible={!!p}
            onClose={() => setMenuFor(null)}
            mine={mine}
            top={top}
            onShare={actPost && p?.visibility !== 'me' ? () => { sharePost(actPost); } : undefined}
            onEdit={p ? () => setEditingPost(p) : undefined}
            comments={p ? { label: commentsRowLabel(commentsOnFor(p.commentsEnabled, profile?.commentsEnabled)), onPress: () => handleToggleComments(p) } : undefined}
            visibility={p && !p.complaint ? { current: p.visibility ?? 'friends', isPublicAuthor: profile?.publicProfile === true, onPick: (v) => handleSetVisibility(p, v) } : undefined}
            onDelete={actPost ? () => deletePost(actPost, undoOwner, () => setPosts((prev) => prev.filter((x) => x.id !== actPost.id))) : undefined}
            onReport={actPost ? () => reportPost(actPost) : undefined}
            onBlock={actPost ? () => blockAuthor(actPost) : undefined}
          />
        );
      })()}
      <EditPostModal
        post={editingPost}
        onClose={() => setEditingPost(null)}
        onSaved={(id, next) => setPosts((prev) => prev.map((x) => (x.id === id ? { ...x, ...next } : x)))}
      />

      {/* The ⋯ beside the sort buttons */}
      <Modal visible={listMenuOpen} animationType="fade" transparent onRequestClose={() => setListMenuOpen(false)}>
        <Pressable style={[styles.menuBackdrop, { backgroundColor: tc.backdrop }]} onPress={() => setListMenuOpen(false)}>
          <Pressable style={[styles.menuSheet, { backgroundColor: tc.card }]} onPress={(e) => e.stopPropagation()}>
            <Pressable
              style={styles.menuRow}
              onPress={() => {
                selection();
                setListMenuOpen(false);
                if (sort === 'hidden') return;
                fellBackRef.current = true;
                setPosts([]);
                setHasMore(true);
                setSort('hidden');
              }}
            >
              <Text style={[styles.menuText, { color: tc.text }]}>Hidden posts</Text>
            </Pressable>
            <Pressable style={[styles.menuRow, styles.menuCancel, { borderTopColor: tc.border }]} onPress={() => { tap(); setListMenuOpen(false); }}>
              <Text style={[styles.menuText, { color: tc.text }]}>Cancel</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

// Card, header, menu and empty-state values are the feed's (app/feed.tsx), so the two tabs match.
const styles = StyleSheet.create({
  headerCol: { paddingHorizontal: SCREEN_PAD, paddingTop: 12, paddingBottom: 8, borderBottomWidth: 1 },
  headerTitle: { fontSize: 18, fontWeight: '800', textAlign: 'center', marginBottom: 6 },
  inputWrap: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, height: 40,
  },
  input: { flex: 1, fontSize: 15, paddingVertical: 0 },
  headerBtnRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8, marginTop: 8 },
  filterBtn: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: 1 },
  filterBtnText: { fontWeight: '800' },

  list: { padding: SCREEN_PAD },
  sectionLabel: { fontSize: 13, fontWeight: '800', marginBottom: 8 },
  peopleBlock: { marginBottom: 8 },
  personRow: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    marginBottom: 8, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 8, borderWidth: 1,
  },
  personName: { fontWeight: 'bold', fontSize: 15 },

  readMoreBtn: { alignSelf: 'flex-start', marginBottom: 6 },
  readMoreTxt: { fontSize: 14, fontWeight: '700' },
  // The gap between cards is on the swipe wrapper, so the color behind a dragged card fits it.
  swipeWrap: { marginBottom: 12 },
  postContainer: { padding: 16, borderRadius: 8, borderWidth: 1 },
  undoRow: { marginBottom: 12, paddingHorizontal: 16, paddingVertical: 4, borderRadius: 8, borderWidth: 1 },
  undoBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, height: 34, borderRadius: 17, borderWidth: 1 },
  undoTxt: { fontSize: 14, fontWeight: '800' },
  postHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  authorCol: { flex: 1, minWidth: 0 },
  postAuthor: { fontWeight: 'bold' },
  followers: { fontSize: 12, marginTop: 1 },
  followBtn: { minWidth: 84, height: 30, paddingHorizontal: 12, borderRadius: 15, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  followTxt: { fontSize: 13, fontWeight: '800' },
  menuBtn: { paddingHorizontal: 6, paddingVertical: 4 },
  menuDots: { fontSize: 18 },

  complaintTag: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', marginBottom: 4 },
  complaintTagPeppers: { fontSize: 12 },
  complaintTagTxt: { fontSize: 12, fontWeight: '800', color: '#E0452B' },
  postTitle: { fontSize: 16, fontWeight: '700', marginBottom: 6 },
  postContent: { marginBottom: 8, marginTop: 4, fontSize: 15, lineHeight: 22 },
  postFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 },
  postDate: { fontSize: 12 },
  viewCommentsBtn: { paddingVertical: 2 },
  viewCommentsTxt: { fontSize: 13, fontWeight: '600' },

  loadMoreBtn: { borderRadius: 12, paddingVertical: 12, marginHorizontal: 32, marginVertical: 16, alignItems: 'center' },
  loadMoreTxt: { color: '#fff', fontWeight: '700', fontSize: 15 },
  endTxt: { textAlign: 'center', fontSize: 13, paddingVertical: 20 },

  menuBackdrop: { flex: 1, justifyContent: 'flex-end' },
  menuSheet: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 24, borderTopLeftRadius: 16, borderTopRightRadius: 16 },
  menuRow: { paddingVertical: 14 },
  menuCancel: { borderTopWidth: StyleSheet.hairlineWidth },
  menuText: { fontSize: 16 },

  emptyState: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32, paddingBottom: 40 },
  emptyTitle: { fontSize: 20, fontWeight: '700', marginBottom: 6 },
  emptyBody: { fontSize: 14, textAlign: 'center', lineHeight: 20, marginBottom: 20 },
});
