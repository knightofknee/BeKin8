// app/search.tsx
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
//   Profiles.followerCount / displayNameLower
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
  serverTimestamp,
  startAfter,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import BottomBar from '../components/BottomBar';
import PostComments from '../components/PostComments';
import LinkPreview from '../components/LinkPreview';
import LinkifiedText from '../components/LinkifiedText';
import { CLAMP_LINES, commentLabel, isLong, shortWhen } from '../lib/postFormat';
import { SCREEN_PAD } from '../components/ui/layout';
import { useAuth } from '../providers/AuthProvider';
import { useTheme } from '../providers/ThemeProvider';
import { useOnline } from '../providers/NetworkProvider';
import { tap, warning, selection } from '../utils/haptics';
import { followerLabel, matchesRest, splitQueryWords } from '../lib/publicSearch';

const PAGE_SIZE = 10; // posts per page
const PEOPLE_MAX = 6; // people rows shown above post results
const MIN_QUERY = 2;  // characters before a search runs

type Sort = 'top' | 'new';
const SORTS: { key: Sort; label: string }[] = [
  { key: 'top', label: 'Top posts' },
  { key: 'new', label: 'Newest' },
];

interface Post {
  id: string;
  authorUid: string;
  content: string;
  title?: string;
  createdAt: Date;
  url?: string;
  commentsEnabled?: boolean;
  complaint?: boolean;
  spice?: number;
  commentCount?: number;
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

function buildPost(d: QueryDocumentSnapshot): Post {
  const data = d.data() as any;
  return {
    id: d.id,
    authorUid: String(data.author ?? ''),
    content: data.content ?? '',
    title: data.title ?? '',
    createdAt: toDate(data.timestampServer ?? data.timestamp ?? data.createdAt),
    url: data.url ?? data.link ?? data.href ?? undefined,
    commentsEnabled: data.commentsEnabled !== false,
    complaint: data.complaint === true,
    spice: typeof data.spice === 'number' ? data.spice : undefined,
    commentCount: typeof data.commentCount === 'number' ? data.commentCount : undefined,
  };
}

type Words = { key: string | null; rest: string[] };

/**
 * One page of public posts: top, newest, or (when `words.key` is set) posts containing that word.
 * Some of what comes back is not shown (a complaint kept to its author's profile, an author who
 * blocked me, a post missing one of the other typed words), and a page made only of those would
 * look like "nothing here" above a Load more button. So it keeps reading until there is something
 * to show, the list ends, or a sane cap is hit.
 */
async function loadPage(
  sortBy: Sort,
  words: Words,
  after: QueryDocumentSnapshot | null,
  seenIds: Set<string>,
): Promise<{ posts: Post[]; last: QueryDocumentSnapshot | null; exhausted: boolean }> {
  const order: QueryConstraint[] = words.key
    ? [where('searchTokens', 'array-contains', words.key), orderBy('topScore', 'desc')]
    : sortBy === 'top'
      ? [orderBy('topScore', 'desc')]
      : [orderBy('timestamp', 'desc')];
  const page: Post[] = [];
  let cursor = after;
  let exhausted = false;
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
    const fresh = snap.docs.filter((d) => {
      if (seenIds.has(d.id)) return false;
      seenIds.add(d.id);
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

  const [selectedPost, setSelectedPost] = useState<Post | null>(null);
  const [menuFor, setMenuFor] = useState<Post | null>(null);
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

  // ── who I follow ────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!me) return;
    let live = true;
    getDocs(query(collection(db, 'Follows'), where('followerUid', '==', me)))
      .then((snap) => {
        if (!live) return;
        setFollowing(new Set(snap.docs.map((d) => String((d.data() as any)?.followeeUid || '')).filter(Boolean)));
      })
      .catch(() => { if (live) setFollowing(new Set()); });
    return () => { live = false; };
  }, [me]);

  // ── first page for the current sort / query ─────────────────────────────────
  const loadFirst = useCallback(async (sortBy: Sort, w: Words, q: string) => {
    const isSearch = q.length > 0;
    const run = ++runRef.current;
    let swapped = false;
    cursorRef.current = null;
    seenIdsRef.current = new Set();
    try {
      // Typed text with no usable word (punctuation only) has no post results.
      const postsPromise = isSearch && !w.key
        ? Promise.resolve({ posts: [] as Post[], last: null, exhausted: true })
        : loadPage(sortBy, w, null, seenIdsRef.current);
      const [r, ppl] = await Promise.all([postsPromise, isSearch ? searchPeople(q) : Promise.resolve([])]);
      if (run !== runRef.current) return;
      if (!isSearch && sortBy === 'top' && r.posts.length === 0 && !fellBackRef.current) {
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
      setPosts([]);
      setPeople([]);
      setHasMore(false);
    } finally {
      if (run === runRef.current && !swapped) { setLoading(false); setRefreshing(false); }
    }
  }, []);

  useEffect(() => {
    setLoading(true);
    loadFirst(sort, words, activeQuery);
  }, [sort, words, activeQuery, loadFirst]);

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
      const r = await loadPage(sort, words, cursorRef.current, seenIdsRef.current);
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
  const handleReport = useCallback((p: Post) => {
    Alert.alert('Report post?', 'Are you sure you want to report this post?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Report', style: 'destructive',
        onPress: async () => {
          warning();
          if (!me) return;
          try {
            await addDoc(collection(db, 'Reports'), {
              targetType: 'post', targetId: p.id, targetOwnerUid: p.authorUid,
              targetOwnerUsername: moduleAuthors[p.authorUid]?.label || null,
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
  }, [me]);

  const handleBlock = useCallback((p: Post) => {
    const name = moduleAuthors[p.authorUid]?.label ?? 'this user';
    Alert.alert('Block user?', `You will no longer see posts from ${name}. Are you sure?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Block', style: 'destructive',
        onPress: async () => {
          warning();
          if (!me || p.authorUid === me) return;
          try {
            await setDoc(doc(db, 'users', me, 'blocks', p.authorUid), { blockedAt: serverTimestamp() });
            Alert.alert('Blocked', 'You will no longer see this user’s content.');
          } catch (e: any) { Alert.alert('Block failed', e?.message ?? 'Try again.'); }
        },
      },
    ]);
  }, [me]);

  const shownPosts = useMemo(() => posts.filter((p) => !blockedUids.has(p.authorUid)), [posts, blockedUids]);
  const shownPeople = useMemo(() => people.filter((u) => !blockedUids.has(u)), [people, blockedUids]);

  const openProfile = (uid: string) => {
    const slug = moduleAuthors[uid]?.username;
    if (!slug) return;
    tap();
    router.push(`/profile/${slug}`);
  };

  const renderPost = ({ item }: { item: Post }) => {
    const author = moduleAuthors[item.authorUid];
    const commentsVisible = item.commentsEnabled !== false && author?.commentsEnabled === true;
    const openThread = () => { tap(); setSelectedPost(item); };
    const followers = followersOf(item.authorUid);
    return (
      // The whole card opens the thread, as in the feed; the author, Follow and the menu dots
      // still win their own taps.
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
          {item.authorUid !== me ? (
            <Pressable
              onPress={() => { tap(); setMenuFor(item); }}
              hitSlop={10}
              style={styles.menuBtn}
              accessibilityRole="button"
              accessibilityLabel="Post options"
              accessibilityHint="Report or block"
            >
              <Text style={[styles.menuDots, { color: tc.subtle }]}>⋯</Text>
            </Pressable>
          ) : null}
        </View>

        {item.complaint ? (
          <View style={styles.complaintTag} accessibilityLabel={`Complaint, ${Math.max(1, Math.min(4, item.spice ?? 1))} of 5 peppers`}>
            <Text style={styles.complaintTagPeppers}>{'🌶️'.repeat(Math.max(1, Math.min(4, item.spice ?? 1)))}</Text>
            <Text style={styles.complaintTagTxt}>Complaint</Text>
          </View>
        ) : null}
        {item.title ? (
          <Text selectable style={[styles.postTitle, { color: tc.text }]} numberOfLines={2}>{item.title}</Text>
        ) : null}

        {item.url ? <LinkPreview url={item.url} /> : null}

        {/* Same list treatment as the Feed (lib/postFormat): long posts open in place. */}
        <LinkifiedText
          text={item.content}
          style={[styles.postContent, { color: tc.text }]}
          linkColor={tc.linkText}
          numberOfLines={isLong(item.content) && !expanded.has(item.id) ? CLAMP_LINES : undefined}
        />
        {isLong(item.content) && !expanded.has(item.id) ? (
          <Pressable onPress={() => { tap(); setExpanded((prev) => new Set(prev).add(item.id)); }} hitSlop={8} style={styles.readMoreBtn} accessibilityRole="button">
            <Text style={[styles.readMoreTxt, { color: tc.linkText }]}>Read more</Text>
          </Pressable>
        ) : null}

        <View style={styles.postFooter}>
          {commentsVisible ? (
            <Pressable onPress={openThread} hitSlop={8} style={({ pressed }) => [styles.viewCommentsBtn, pressed && { opacity: 0.7 }]}>
              <Text style={[styles.viewCommentsTxt, { color: tc.linkText }]}>
                💬 {commentLabel(item.commentCount)}
              </Text>
            </Pressable>
          ) : <View />}
        </View>
      </Pressable>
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
            </View>
          ) : null}
        </View>

        <FlatList
          style={{ flex: 1, backgroundColor: tc.bg }}
          data={loading ? [] : shownPosts}
          keyExtractor={(item) => item.id}
          // Follow taps and typing change what a card shows without changing the post itself.
          extraData={[following, followBusy, countDelta, people]}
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
            ) : searching ? (
              <View style={styles.emptyState}>
                <Text style={[styles.emptyTitle, { color: tc.text }]}>No posts found</Text>
                <Text style={[styles.emptyBody, { color: tc.subtle }]}>
                  Post search matches whole words. Try a different word.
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
            onClose={() => setSelectedPost(null)}
          />
        )}
      </Modal>

      {/* Post menu */}
      <Modal visible={!!menuFor} animationType="fade" transparent onRequestClose={() => setMenuFor(null)}>
        <Pressable style={[styles.menuBackdrop, { backgroundColor: tc.backdrop }]} onPress={() => setMenuFor(null)}>
          <Pressable style={[styles.menuSheet, { backgroundColor: tc.card }]} onPress={(e) => e.stopPropagation()}>
            <Pressable style={styles.menuRow} onPress={() => { const p = menuFor; setMenuFor(null); if (p) handleReport(p); }}>
              <Text style={[styles.menuText, { color: tc.text }]}>Report</Text>
            </Pressable>
            <Pressable style={styles.menuRow} onPress={() => { const p = menuFor; setMenuFor(null); if (p) handleBlock(p); }}>
              <Text style={[styles.menuText, { color: tc.text }]}>Block user</Text>
            </Pressable>
            <Pressable style={[styles.menuRow, styles.menuCancel, { borderTopColor: tc.border }]} onPress={() => { tap(); setMenuFor(null); }}>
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
  postContainer: { marginBottom: 12, padding: 16, borderRadius: 8, borderWidth: 1 },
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
