// app/profile/[username].tsx
import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import {
  ActivityIndicator,
  View,
  Text,
  FlatList,
  StyleSheet,
  Pressable,
  Linking,
  Modal,
  TextInput,
  Alert,
  ScrollView,
  Animated,
  Platform,
  Keyboard,
  KeyboardAvoidingView,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTourTarget } from '../../providers/TourProvider';
import { goTab } from '../../lib/nav';
import { auth, db } from '../../firebase.config';
import { ucsDelete } from '../../lib/ucs/api';
import {
  collection,
  doc,
  getDocs,
  setDoc,
  deleteDoc,
  updateDoc,
  query,
  where,
  orderBy,
  limit,
  startAfter,
  QueryDocumentSnapshot,
  onSnapshot,
  getDoc,
  serverTimestamp,
} from 'firebase/firestore';
import PostComments from '../../components/PostComments';
import ListViewModal from '../../components/ListViewModal';
import PostList, { ListRows } from '../../components/PostList';
import ListSuggestions from '../../components/ListSuggestions';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import LinkifiedText from '../../components/LinkifiedText';
import { useTheme } from '../../providers/ThemeProvider';
import { useOnline } from '../../providers/NetworkProvider';
import { commentsOnFor, commentsRowLabel, postCommentsFlag, switchPostComments } from '../../lib/postCommentsSwitch';
import { useAuth } from '../../providers/AuthProvider';
import { tap, press, warning, selection } from '../../utils/haptics';
import { parseListLink, shareProfileLink } from '../../lib/outsideLinks';
import { followerLabel } from '../../lib/publicSearch';
import { effectiveVisibility, setPostVisibility, visibilityLabel, visibilityOf, type PostVisibility } from '../../lib/postVisibility';
import { canSeeList, listVisibilityOf, setListVisibility, type ListVisibility } from '../../lib/listVisibility';
import VisibilityMenuRows from '../../components/VisibilityMenuRows';
import PostMenu from '../../components/PostMenu';
import ExpandButton from '../../components/ExpandButton';
import EditPostModal from '../../components/EditPostModal';
import { blockAuthor, deletePost, reportPost, sharePost } from '../../lib/postActions';
import { quoteOf, schedulePending, undoPending, usePendingUndo, useUndoOwner } from '../../lib/pendingUndo';
import UndoRow from '../../components/UndoRow';

const PAGE_SIZE = 15;

function SkeletonBlock({ width, height, style, color }: { width: number | string; height: number; style?: any; color?: string }) {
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
      style={[{ width, height, borderRadius: 6, backgroundColor: color || '#E5E7EB', opacity: anim }, style]}
    />
  );
}

function ProfileSkeleton({ skeletonColor }: { skeletonColor?: string }) {
  return (
    <View style={{ alignItems: 'center', paddingVertical: 32, paddingHorizontal: 16 }}>
      <SkeletonBlock width={72} height={72} style={{ borderRadius: 36 }} color={skeletonColor} />
      <SkeletonBlock width={160} height={22} style={{ marginTop: 14 }} color={skeletonColor} />
      <SkeletonBlock width={100} height={14} style={{ marginTop: 8 }} color={skeletonColor} />
      <View style={{ width: '100%', marginTop: 32, gap: 16 }}>
        <SkeletonBlock width="100%" height={100} style={{ borderRadius: 8 }} color={skeletonColor} />
        <SkeletonBlock width="100%" height={100} style={{ borderRadius: 8 }} color={skeletonColor} />
      </View>
    </View>
  );
}

const PROFILE_COLORS = [
  '#2F6FED', '#6366F1', '#8B5CF6', '#EC4899', '#EF4444',
  '#F97316', '#EAB308', '#22C55E', '#14B8A6', '#06B6D4',
  '#64748B', '#111827',
];

interface Post {
  id: string;
  authorUid: string;
  authorUsername: string;
  title?: string;
  content: string;
  url?: string;
  createdAt: Date;
  commentsEnabled?: boolean;
  authorCommentsEnabled: boolean;
  /** Posted as a complaint (create-post complaint mode); spice = its peppers. */
  complaint?: boolean;
  takeSuggestions?: boolean;
  spice?: number;
  feedHidden?: boolean;
  /** The author's choice of who sees it (lib/postVisibility). */
  visibility?: PostVisibility;
  _timestamp: number;
}

/** One row of the Complaints section. On your own profile these come from users/{me}/complaints
 *  (every complaint, hidden ones too); on someone else's, from their complaint posts. */
interface ComplaintRow {
  id: string;
  title: string;
  content: string;
  spice: number;
  createdAt: Date | null;
  /** The BeKin post that shows it to friends, if any. */
  post: Post | null;
  postId: string | null;
  visibility: 'feed' | 'profile' | 'hidden';
  /** Its page on the Universal Complaint System (owner only). */
  url: string | null;
}

const COMPLAINT_RED = '#E0452B';
const PINS_SHOWN = 10;
const POSTS_SHOWN = 10;
const COMPLAINTS_SHOWN = 3;
const LIST_LINES = 10;

interface ListItem {
  text: string;
  link?: string;
}

interface UserList {
  id: string;
  title: string;
  items: ListItem[];
  order?: number;
  style?: 'bullets' | 'numbers';
  visibility: ListVisibility;
}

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

export default function ProfileScreen() {
  const { username, editDisplayName, list: listParam } = useLocalSearchParams<{ username: string; editDisplayName?: string; list?: string }>();
  const router = useRouter();
  const me = auth.currentUser;
  const { colors } = useTheme();
  const online = useOnline();
  const undoOwner = useUndoOwner();
  const pendingUndo = usePendingUndo();
  const [loadError, setLoadError] = useState(false);

  const [resolvedUid, setResolvedUid] = useState<string | null>(null);
  const [resolvedUsername, setResolvedUsername] = useState<string>('');
  const [displayName, setDisplayName] = useState<string>('');
  const [profileColor, setProfileColor] = useState<string>('#2F6FED');
  const [bio, setBio] = useState('');
  const [editingBio, setEditingBio] = useState(false);
  const [bioDraft, setBioDraft] = useState('');
  const [authorCommentsEnabled, setAuthorCommentsEnabled] = useState(false);
  const [notFound, setNotFound] = useState(false);
  // ── Public profiles and following ──
  // viaPublic: this profile is outside my audience (not a friend) and was found because it is
  // public, so its posts are read with the public query. inTheirCircle: I am already a friend or
  // friend-of-friend, so there is nothing to follow.
  const { profile: myProfile } = useAuth();
  const viaPublicRef = useRef(false);
  const [targetPublic, setTargetPublic] = useState(false);
  // Server-kept (functions/src/search.ts); shown on public profiles only. null = not known yet.
  const [followerCount, setFollowerCount] = useState<number | null>(null);
  const [inTheirCircle, setInTheirCircle] = useState(true);
  const [following, setFollowing] = useState<boolean | null>(null);
  const [followBusy, setFollowBusy] = useState(false);
  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);
  // The posts load after the profile itself; the header, bio and lists never wait on them.
  const [postsLoading, setPostsLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [lastDoc, setLastDoc] = useState<QueryDocumentSnapshot | null>(null);
  const [selectedPost, setSelectedPost] = useState<Post | null>(null);
  // A tap on the post opens on the post; a tap on its comment count opens on the comments.
  const [openOn, setOpenOn] = useState<'post' | 'comments'>('post');

  // Lists
  // Every list of this profile as read; `lists` below is the ones this viewer may see
  // (lib/listVisibility: Only me / Friends only / Public).
  const [allLists, setLists] = useState<UserList[]>([]);
  const lists = useMemo(() => {
    const isOwner = !!(me && resolvedUid && me.uid === resolvedUid);
    return allLists.filter((l) => canSeeList(l.visibility, { isOwner, inCircle: inTheirCircle, ownerPublic: targetPublic }));
  }, [allLists, me?.uid, resolvedUid, inTheirCircle, targetPublic]);
  const [expandedListId, setExpandedListId] = useState<string | null>(null);
  const [editingList, setEditingList] = useState<UserList | null>(null);
  const [editTitle, setEditTitle] = useState('');
  // removed: taken out while editing; it shows as an Undo row until Save or Cancel.
  const [editItems, setEditItems] = useState<(ListItem & { removed?: boolean })[]>([]);
  const [showColorPicker, setShowColorPicker] = useState(false);

  // Display name editing
  const [editingDisplayName, setEditingDisplayName] = useState(false);
  const [displayNameDraft, setDisplayNameDraft] = useState('');
  const displayNameInputRef = useRef<TextInput>(null);
  const bioInputRef = useRef<TextInput>(null);

  // Coach-mark tour targets (used when the beacon tour branches into the profile).
  const heroTarget = useTourTarget('profile-displayname');
  const bioTarget = useTourTarget('profile-bio');

  // Imperatively focus edit inputs after they mount, autoFocus is unreliable
  // when the TextInput is rendered inside a FlatList ListHeaderComponent.
  useEffect(() => {
    if (!editingDisplayName) return;
    const t = setTimeout(() => displayNameInputRef.current?.focus(), 50);
    return () => clearTimeout(t);
  }, [editingDisplayName]);

  // Deep-link: ?editDisplayName=1 opens the editor on mount (e.g. tapping
  // "Display name" from the friends screen lands here pre-armed). Wait for the
  // profile to finish loading so displayName/resolvedUsername are populated
  // before seeding the draft.
  const didAutoOpenDisplayNameRef = useRef(false);
  useEffect(() => {
    if (didAutoOpenDisplayNameRef.current) return;
    if (!editDisplayName) return;
    if (loading || !resolvedUid) return;
    // Inline the "is this my profile?" check to avoid a forward reference
    // to isOwnProfile which is declared later in the component.
    const owns = !!(me && me.uid === resolvedUid);
    if (!owns) return;
    didAutoOpenDisplayNameRef.current = true;
    setDisplayNameDraft(displayName === resolvedUsername ? '' : displayName);
    setEditingDisplayName(true);
    // Clear the param so a re-render doesn't re-open the editor after dismissal.
    router.setParams({ editDisplayName: undefined as any });
  }, [editDisplayName, loading, resolvedUid, me, displayName, resolvedUsername, router]);
  useEffect(() => {
    if (!editingBio) return;
    const t = setTimeout(() => bioInputRef.current?.focus(), 50);
    return () => clearTimeout(t);
  }, [editingBio]);

  // List menu
  const [listMenuFor, setListMenuFor] = useState<UserList | null>(null);
  const listTapRef = useRef(0);
  // A LIST LINK (?list=ID, from a post that shares a list): the page scrolls to that list and
  // the list opens on top of it, whole, the way a tapped post does.
  const [viewList, setViewList] = useState<UserList | null>(null);
  const flatRef = useRef<FlatList<Post>>(null);
  const listSectionY = useRef(0);
  const listCardY = useRef<Record<string, number>>({});
  const openedListRef = useRef<string | null>(null);
  useEffect(() => {
    const id = typeof listParam === 'string' ? listParam : '';
    if (!id || loading || openedListRef.current === id) return;
    const target = lists.find((l) => l.id === id);
    if (!target) return;
    openedListRef.current = id;
    setViewList(target);
    // After a beat, so the header has been laid out and the list's place is known.
    const t = setTimeout(() => {
      const y = listSectionY.current + (listCardY.current[id] ?? 0);
      flatRef.current?.scrollToOffset({ offset: Math.max(0, y - 12), animated: false });
    }, 350);
    return () => clearTimeout(t);
  }, [listParam, lists, loading]);

  // Post menu
  const [menuFor, setMenuFor] = useState<Post | null>(null);
  const [editingPost, setEditingPost] = useState<Post | null>(null);

  const isOwnProfile = !!(me && resolvedUid && me.uid === resolvedUid);

  // Resolve username → uid + profile
  useEffect(() => {
    if (!username) return;
    const lower = String(username).toLowerCase();
    const myUid = auth.currentUser?.uid ?? '__none__';
    // Same rules-are-not-filters constraint: the Profiles read rule is audience-based, so a
    // lookup by username alone would be denied outright. With the audience filter, a profile
    // outside my audience simply returns nothing.
    const inAudience = query(
      collection(db, 'Profiles'),
      where('audienceUids', 'array-contains', myUid),
      where('usernameLower', '==', lower),
      limit(1)
    );
    // A stranger's profile is still readable when they made it public; this filter proves that.
    const asPublic = query(
      collection(db, 'Profiles'),
      where('publicProfile', '==', true),
      where('usernameLower', '==', lower),
      limit(1)
    );
    viaPublicRef.current = false;
    // MY OWN PROFILE needs no lookup to start: who I am is already in memory. This used to sit on
    // a skeleton until the username query answered, and that query has no deadline, so a
    // connection that had gone quiet (Brian, 2026-12-04: Edit profile spun until he backed out
    // and tried again) left the whole screen empty. The query below still runs and fills in the
    // rest (bio, follower count).
    const mine = !!myProfile?.username && myProfile.username.toLowerCase() === lower && myUid !== '__none__';
    if (mine) {
      setResolvedUid(myUid);
      setResolvedUsername(myProfile!.username);
      setDisplayName((cur) => cur || myProfile!.displayName || myProfile!.username);
      if (myProfile!.avatarColor) setProfileColor(myProfile!.avatarColor);
      setAuthorCommentsEnabled(myProfile!.commentsEnabled === true);
      setLoading(false);
    }
    let live = true;
    let settled = false;
    const lookup = () => getDocs(inAudience).then(async (first) => {
      if (!first.empty) return first;
      const pub = await getDocs(asPublic);
      if (pub.empty) return pub;
      // Someone who blocked me stays "not found" even though their profile is public. (The block
      // doc is readable by the blocked person by id.)
      const blockedMe = await getDoc(doc(db, 'users', pub.docs[0].id, 'blocks', myUid)).then((b) => b.exists()).catch(() => false);
      if (blockedMe) return first;
      viaPublicRef.current = true;
      return pub;
    });
    // One quiet second try: a lookup that has said nothing for 6 seconds is asked again, which is
    // what backing out and reopening did by hand. Whichever answers first wins.
    const first = lookup();
    const again = new Promise<Awaited<ReturnType<typeof lookup>>>((resolve, reject) => {
      const t = setTimeout(() => { if (live && !settled) lookup().then(resolve, reject); }, 6000);
      first.then(() => clearTimeout(t), () => clearTimeout(t));
    });
    Promise.race([first, again]).then((snap) => {
      settled = true;
      if (!live) return;
      if (snap.empty) {
        if (mine) return; // my own profile is already on screen
        setNotFound(true);
        setLoading(false);
        return;
      }
      const d = snap.docs[0];
      const data = d.data() as any;
      setResolvedUid(d.id);
      setResolvedUsername(data.username || String(username));
      setDisplayName(data.displayName || data.username || String(username));
      // Fall back to legacy `avatarColor` for older accounts that predate the
      // `profileColor` field name.
      setProfileColor(data.profileColor || data.avatarColor || '#2F6FED');
      setBio(data.bio || '');
      setAuthorCommentsEnabled(data.commentsEnabled === true);
      setTargetPublic(data.publicProfile === true);
      setFollowerCount(typeof data.followerCount === 'number' ? data.followerCount : null);
      setInTheirCircle(Array.isArray(data.audienceUids) && data.audienceUids.includes(myUid));
      setLoading(false);
    }).catch((err: any) => {
      settled = true;
      if (!live || mine) return;
      // Profiles are audience-scoped, so a profile outside my audience (not a friend, and not a
      // mutually-opted-in friend-of-friend) comes back permission-denied. Surface that as plain
      // "not found" rather than an error: it is the correct answer for this viewer, and it avoids
      // confirming to a stranger that the account exists.
      if (err?.code === 'permission-denied') {
        setNotFound(true);
        setLoading(false);
        return;
      }
      // Anything else is a genuine network/load failure, not proof the user doesn't exist.
      setLoadError(true);
      setLoading(false);
    });
    return () => { live = false; };
  }, [username, myProfile?.username]);

  // Load lists
  useEffect(() => {
    if (!resolvedUid) return;
    const col = collection(db, 'Profiles', resolvedUid, 'lists');
    // Ask only for what I may see (lib/listVisibility): the read rule checks each list's
    // visibility, and Firestore refuses a query that could return a list I may not read.
    const mine = me?.uid === resolvedUid;
    const allowed = inTheirCircle ? ['public', 'friends'] : ['public'];
    const unsub = onSnapshot(
      mine ? col : query(col, where('visibility', 'in', allowed)),
      (snap) => {
        const arr: UserList[] = [];
        snap.forEach((d) => {
          const data = d.data() as any;
          arr.push({
            id: d.id,
            title: data.title || '',
            items: Array.isArray(data.items) ? data.items : [],
            order: typeof data.order === 'number' ? data.order : (data.createdAt || 0),
            style: data.style === 'numbers' ? 'numbers' : 'bullets',
            visibility: listVisibilityOf(data),
          });
        });
        // Fallback sort for lists without order field
        arr.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
        setLists(arr);
      },
      () => {}
    );
    return unsub;
  }, [resolvedUid, me?.uid, inTheirCircle]);

  const toPost = (id: string, data: any, uid: string, commentsOn: boolean): Post => {
    const rawTs = data.timestamp ?? data.createdAt;
    return {
      id,
      authorUid: uid,
      authorUsername: displayName,
      title: data.title ?? '',
      content: data.content ?? '',
      url: data.url ?? data.link ?? data.href ?? undefined,
      createdAt: toDate(rawTs),
      commentsEnabled: postCommentsFlag(data),
      authorCommentsEnabled: commentsOn,
      complaint: data.complaint === true,
      takeSuggestions: data.takeSuggestions === true,
      spice: typeof data.spice === 'number' ? data.spice : undefined,
      feedHidden: data.feedHidden === true,
      visibility: visibilityOf(data),
      _timestamp: toTimestamp(rawTs),
    };
  };

  const loadPage = useCallback(async (
    uid: string,
    commentsOn: boolean,
    after: QueryDocumentSnapshot | null
  ): Promise<Post[]> => {
    // audienceUids array-contains is required for the query to be permitted at all (rules are not
    // filters), and it is also what makes a non-friend's profile show no posts rather than erroring.
    // A public stranger's posts are read through the server-stamped `public` flag instead.
    const base = query(
      collection(db, 'Posts'),
      viaPublicRef.current
        ? where('public', '==', true)
        : where('audienceUids', 'array-contains', auth.currentUser?.uid ?? '__none__'),
      where('author', '==', uid),
      orderBy('timestamp', 'desc'),
      limit(PAGE_SIZE),
    );
    const q = after ? query(base, startAfter(after)) : base;
    const snap = await getDocs(q);

    setLastDoc(snap.docs[snap.docs.length - 1] ?? null);
    setHasMore(snap.docs.length >= PAGE_SIZE);

    return snap.docs.map((d) => toPost(d.id, d.data(), uid, commentsOn));
  }, [displayName]);

  // "My profile only" posts (complaints kept out of friends' feeds). Friends are deliberately NOT
  // in those posts' audienceUids (that is what keeps them out of every build's feed), so the
  // query above never returns them for someone else's profile; they are listed under
  // profileAudienceUids and read here, once. The author's own come back from the query above,
  // and a public stranger's through the `public` flag.
  const loadProfileOnly = useCallback(async (uid: string, commentsOn: boolean): Promise<Post[]> => {
    const meUid = auth.currentUser?.uid;
    if (!meUid || meUid === uid || viaPublicRef.current) return [];
    try {
      const snap = await getDocs(query(
        collection(db, 'Posts'),
        where('profileAudienceUids', 'array-contains', meUid),
        where('author', '==', uid),
        orderBy('timestamp', 'desc'),
        limit(50),
      ));
      return snap.docs.map((d) => toPost(d.id, d.data(), uid, commentsOn));
    } catch {
      return []; // the profile still shows everything else
    }
  }, [displayName]);

  const mergePosts = (lists: Post[][]): Post[] => {
    const byId = new Map<string, Post>();
    for (const list of lists) for (const p of list) if (!byId.has(p.id)) byId.set(p.id, p);
    return Array.from(byId.values()).sort((a, b) => b._timestamp - a._timestamp);
  };

  // Load first page once uid is resolved
  useEffect(() => {
    if (!resolvedUid) return;
    setPostsLoading(true);
    Promise.all([
      loadPage(resolvedUid, authorCommentsEnabled, null),
      loadProfileOnly(resolvedUid, authorCommentsEnabled),
    ])
      .then((lists) => setPosts(mergePosts(lists)))
      .catch(() => {})
      .finally(() => setPostsLoading(false));
  }, [resolvedUid]);

  // Following: only between two public profiles, and only for someone who is not already a friend.
  const canFollow = !isOwnProfile && !!resolvedUid && targetPublic && !inTheirCircle && myProfile?.publicProfile === true;
  useEffect(() => {
    if (!canFollow || !me || !resolvedUid) { setFollowing(null); return; }
    let live = true;
    getDoc(doc(db, 'Follows', `${me.uid}_${resolvedUid}`))
      .then((snap) => { if (live) setFollowing(snap.exists()); })
      .catch(() => { if (live) setFollowing(false); });
    return () => { live = false; };
  }, [canFollow, me?.uid, resolvedUid]);
  const toggleFollow = async () => {
    if (!me || !resolvedUid || following === null || followBusy) return;
    selection();
    const next = !following;
    const ref = doc(db, 'Follows', `${me.uid}_${resolvedUid}`);
    setFollowBusy(true);
    setFollowing(next);
    try {
      if (next) await setDoc(ref, { followerUid: me.uid, followeeUid: resolvedUid, createdAt: serverTimestamp() });
      else await deleteDoc(ref);
      // The server recounts; this just keeps the number on screen in step with the button.
      setFollowerCount((c) => (c === null ? c : Math.max(0, c + (next ? 1 : -1))));
    } catch (e: any) {
      setFollowing(!next);
      Alert.alert(next ? "Couldn't follow" : "Couldn't unfollow", e?.code === 'permission-denied' ? 'This profile is not open to follows right now.' : 'Try again in a moment.');
    } finally {
      setFollowBusy(false);
    }
  };

  const loadMore = async () => {
    if (loadingMore || !hasMore || !lastDoc || !resolvedUid) return;
    setLoadingMore(true);
    try {
      const fetched = await loadPage(resolvedUid, authorCommentsEnabled, lastDoc);
      setPosts((prev) => mergePosts([prev, fetched]));
    } catch {} finally {
      setLoadingMore(false);
    }
  };

  // ── Pinned posts ──
  // Profiles/{uid}.pinnedPostIds, in the owner's order. Shown above Lists.
  const [pinnedIds, setPinnedIds] = useState<string[]>([]);
  const [pinnedPosts, setPinnedPosts] = useState<Post[]>([]);
  const [pinsOpen, setPinsOpen] = useState(false);
  const [postsShown, setPostsShown] = useState(POSTS_SHOWN);
  const [complaintsOpen, setComplaintsOpen] = useState(false);
  const [myComplaints, setMyComplaints] = useState<ComplaintRow[] | null>(null);
  const [complaintMenuFor, setComplaintMenuFor] = useState<ComplaintRow | null>(null);

  useEffect(() => {
    if (!resolvedUid) return;
    return onSnapshot(doc(db, 'Profiles', resolvedUid), (snap) => {
      const ids = (snap.data() as any)?.pinnedPostIds;
      setPinnedIds(Array.isArray(ids) ? ids.filter((x: any) => typeof x === 'string') : []);
    }, () => {});
  }, [resolvedUid]);

  const pinKey = pinnedIds.join(',');
  useEffect(() => {
    if (!resolvedUid) return;
    if (!pinnedIds.length) { setPinnedPosts([]); return; }
    let live = true;
    Promise.all(pinnedIds.map((id) => getDoc(doc(db, 'Posts', id)).catch(() => null))).then((snaps) => {
      if (!live) return;
      setPinnedPosts(
        snaps
          .filter((x): x is NonNullable<typeof x> => !!x && x.exists() && (x.data() as any)?.author === resolvedUid)
          .map((x) => toPost(x.id, x.data(), resolvedUid, authorCommentsEnabled))
      );
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvedUid, pinKey, authorCommentsEnabled]);

  const savePins = async (ids: string[]) => {
    if (!me) return;
    setPinnedIds(ids);
    try { await setDoc(doc(db, 'Profiles', me.uid), { pinnedPostIds: ids }, { merge: true }); } catch {}
  };
  // A post that really went away (a held delete commits after I leave, lib/pendingUndo), off the
  // pins as they are THEN, not as they were when I tapped Delete.
  const pinnedRef = useRef(pinnedIds);
  pinnedRef.current = pinnedIds;
  const unpinGone = (postId: string) => {
    if (pinnedRef.current.includes(postId)) void savePins(pinnedRef.current.filter((x) => x !== postId));
  };
  const togglePin = (p: Post) => {
    selection();
    void savePins(pinnedIds.includes(p.id) ? pinnedIds.filter((x) => x !== p.id) : [...pinnedIds, p.id]);
  };
  const swapPins = (a: number, b: number) => {
    if (a < 0 || b < 0 || a >= pinnedIds.length || b >= pinnedIds.length) return;
    tap();
    const next = [...pinnedIds];
    [next[a], next[b]] = [next[b], next[a]];
    void savePins(next);
  };

  // ── Complaints ──
  // Mine: everything I sent to the complaint system from here, hidden ones included.
  useEffect(() => {
    if (!isOwnProfile || !me) { setMyComplaints(null); return; }
    return onSnapshot(collection(db, 'users', me.uid, 'complaints'), (snap) => {
      const rows: ComplaintRow[] = snap.docs.map((d) => {
        const c = d.data() as any;
        return {
          id: d.id,
          title: typeof c.title === 'string' ? c.title : '',
          content: typeof c.content === 'string' ? c.content : '',
          spice: typeof c.spice === 'number' ? c.spice : 1,
          createdAt: typeof c.createdAt?.toDate === 'function' ? c.createdAt.toDate() : null,
          post: null,
          postId: typeof c.postId === 'string' ? c.postId : null,
          visibility: c.visibility === 'feed' || c.visibility === 'profile' ? c.visibility : 'hidden',
          url: typeof c.url === 'string' ? c.url : null,
        };
      });
      rows.sort((a, b) => (b.createdAt?.getTime() ?? Infinity) - (a.createdAt?.getTime() ?? Infinity));
      setMyComplaints(rows);
    }, () => setMyComplaints([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOwnProfile, me?.uid]);

  const regularPosts = posts.filter((p) => !p.complaint);
  const complaintRows: ComplaintRow[] = myComplaints
    ? myComplaints.map((c) => ({ ...c, post: posts.find((p) => p.id === c.postId) ?? null }))
    : posts.filter((p) => p.complaint).map((p) => ({
        id: p.id, title: p.title ?? '', content: p.content, spice: p.spice ?? 1, createdAt: p.createdAt,
        post: p, postId: p.id, visibility: p.feedHidden ? 'profile' as const : 'feed' as const, url: null,
      }));

  /**
   * Take a complaint away from friends: its BeKin post goes (comments with it), the record stays.
   * No confirm: it turns into an Undo row, and only really happens when I leave (lib/pendingUndo).
   */
  const hideComplaint = (c: ComplaintRow) => {
    if (!me) return;
    const uid = me.uid;
    selection();
    schedulePending(`complaint:${c.id}`, {
      label: `Hid ${quoteOf(c.title || c.content, 'complaint')} from friends`,
      owner: undoOwner,
      failTitle: 'Could not hide it',
      commit: async () => {
        // The post may already be gone (deleted from its ⋯): then there is nothing to delete, and
        // deleting a missing post is refused by the rules, which would stop the record update.
        if (c.postId && (await getDoc(doc(db, 'Posts', c.postId))).exists()) await deleteDoc(doc(db, 'Posts', c.postId));
        await updateDoc(doc(db, 'users', uid, 'complaints', c.id), { visibility: 'hidden', postId: null });
        setPosts((prev) => prev.filter((x) => x.id !== c.postId));
        if (c.postId) unpinGone(c.postId);
      },
    });
  };

  /** Delete a complaint everywhere: off the Universal Complaint System, and off BeKin. */
  const deleteComplaint = (c: ComplaintRow) => {
    if (!me) return;
    // Asks, then an Undo row until I leave (lib/pendingUndo).
    Alert.alert('Delete this complaint?', 'It comes off the Universal Complaint System and off BeKin.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive',
        onPress: () => {
          warning();
          schedulePending(`complaint:${c.id}`, {
            label: `Deleted ${quoteOf(c.title || c.content, 'complaint')}`,
            owner: undoOwner,
            failTitle: "Couldn't delete it",
            commit: async () => {
              await ucsDelete(c.id);
              if (c.postId) {
                setPosts((prev) => prev.filter((x) => x.id !== c.postId));
                unpinGone(c.postId);
              }
            },
          });
        },
      },
    ]);
  };

  // ── Color picker ──
  const handleColorChange = async (color: string) => {
    selection();
    if (!me || !resolvedUid || me.uid !== resolvedUid) return;
    setProfileColor(color);
    try {
      await setDoc(doc(db, 'Profiles', me.uid), { profileColor: color }, { merge: true });
    } catch {}
  };

  // ── Bio ──
  const handleEditBio = () => {
    setBioDraft(bio);
    setEditingBio(true);
  };

  const handleSaveBio = async () => {
    press();
    if (!me || !resolvedUid || me.uid !== resolvedUid) return;
    const trimmed = bioDraft.trim();
    // No-op when nothing changed, just dismiss the editor.
    if (trimmed === (bio || '').trim()) {
      setEditingBio(false);
      return;
    }
    try {
      await setDoc(doc(db, 'Profiles', me.uid), { bio: trimmed }, { merge: true });
      setBio(trimmed);
      setEditingBio(false);
    } catch (e: any) {
      Alert.alert('Error', e?.message ?? 'Could not save bio.');
    }
  };

  // ── Display Name ──
  const handleEditDisplayName = () => {
    setDisplayNameDraft(displayName === resolvedUsername ? '' : displayName);
    setEditingDisplayName(true);
  };

  const handleSaveDisplayName = async () => {
    press();
    if (!me || !resolvedUid || me.uid !== resolvedUid) return;
    const trimmed = displayNameDraft.trim();
    if (trimmed && (trimmed.length < 3 || trimmed.length > 40)) {
      Alert.alert('Invalid', 'Display name must be 3–40 characters, or empty to use your username.');
      return;
    }
    // No-op when nothing changed, just dismiss the editor (saves a Firestore write).
    const currentNormalized = displayName === resolvedUsername ? '' : displayName;
    if (trimmed === currentNormalized) {
      setEditingDisplayName(false);
      return;
    }
    try {
      await setDoc(doc(db, 'Profiles', me.uid), { displayName: trimmed || '' }, { merge: true });
      setDisplayName(trimmed || resolvedUsername);
      setEditingDisplayName(false);
    } catch (e: any) {
      Alert.alert('Error', e?.message ?? 'Could not save display name.');
    }
  };

  // ── List CRUD ──
  const handleAddList = () => {
    const hasLists = lists.length > 0;
    setEditingList({ id: '', title: '', items: [], visibility: 'public' });
    setEditTitle(hasLists ? '' : 'Top Recommendations');
    setEditItems([{ text: '', link: '' }]);
  };

  const handleEditList = (list: UserList) => {
    setEditingList(list);
    setEditTitle(list.title);
    setEditItems(list.items.length > 0 ? [...list.items] : [{ text: '', link: '' }]);
  };

  const handleDeleteList = (list: UserList) => {
    if (!me || !resolvedUid) return;
    const uid = me.uid;
    // Asks, then an Undo row until I leave (lib/pendingUndo).
    Alert.alert('Delete list?', `Remove "${list.title}"?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive',
        onPress: () => {
          warning();
          schedulePending(`list:${uid}/${list.id}`, {
            label: `Deleted ${quoteOf(list.title, 'list')}`,
            owner: undoOwner,
            commit: () => deleteDoc(doc(db, 'Profiles', uid, 'lists', list.id)),
          });
        },
      },
    ]);
  };

  const [savingList, setSavingList] = useState(false);
  const handleSaveList = async () => {
    press();
    if (!me || !resolvedUid || !editingList || savingList) return;
    const title = editTitle.trim();
    if (!title) {
      Alert.alert('Title required', 'Please enter a list title.');
      return;
    }
    // Prevent duplicate titles (allow same title when editing the same list)
    const duplicate = lists.find(
      (l) => l.title.toLowerCase() === title.toLowerCase() && l.id !== editingList.id
    );
    if (duplicate) {
      Alert.alert('Duplicate title', 'You already have a list with that name.');
      return;
    }
    const items = editItems
      .filter((i) => !i.removed && i.text.trim())
      .map((i) => {
        const link = (i.link || '').trim();
        return link ? { text: i.text.trim(), link } : { text: i.text.trim() };
      });

    setSavingList(true);
    try {
      if (editingList.id) {
        await setDoc(
          doc(db, 'Profiles', me.uid, 'lists', editingList.id),
          { title, items },
          { merge: true }
        );
      } else {
        const newId = `list_${Date.now()}`;
        const maxOrder = lists.reduce((max, l) => Math.max(max, l.order ?? 0), 0);
        await setDoc(doc(db, 'Profiles', me.uid, 'lists', newId), {
          title,
          items,
          order: maxOrder + 1,
          createdAt: Date.now(),
          visibility: 'public',
        });
      }
      setEditingList(null);
    } catch (e: any) {
      Alert.alert('Error', e?.message ?? 'Could not save list.');
    } finally {
      setSavingList(false);
    }
  };

  const insets = useSafeAreaInsets();
  const editScrollRef = useRef<ScrollView>(null);
  const lastInputFocusedRef = useRef(false);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  useEffect(() => {
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvt, (e) => {
      setKeyboardHeight(e.endCoordinates?.height ?? 0);
      if (lastInputFocusedRef.current) {
        setTimeout(() => editScrollRef.current?.scrollToEnd({ animated: true }), 50);
        setTimeout(() => editScrollRef.current?.scrollToEnd({ animated: true }), 250);
      }
    });
    const hideSub = Keyboard.addListener(hideEvt, () => setKeyboardHeight(0));
    return () => { showSub.remove(); hideSub.remove(); };
  }, []);
  const addEditItem = () => {
    setEditItems((prev) => [...prev, { text: '', link: '' }]);
    setTimeout(() => editScrollRef.current?.scrollToEnd({ animated: true }), 150);
  };

  // No confirm: an item with words turns into an Undo row in its place (nothing is saved until
  // Save anyway); an empty one just goes.
  const removeEditItem = (index: number) => {
    const item = editItems[index];
    if (item?.text?.trim()) {
      selection();
      setEditItems((prev) => prev.map((x, i) => (i === index ? { ...x, removed: true } : x)));
    } else {
      setEditItems((prev) => prev.filter((_, i) => i !== index));
    }
  };

  const updateEditItem = (index: number, field: 'text' | 'link', value: string) => {
    setEditItems((prev) => prev.map((item, i) => i === index ? { ...item, [field]: value } : item));
  };

  const swapLists = async (indexA: number, indexB: number) => {
    if (!me || indexA < 0 || indexB < 0 || indexA >= lists.length || indexB >= lists.length) return;
    const a = lists[indexA];
    const b = lists[indexB];
    const orderA = a.order ?? indexA;
    const orderB = b.order ?? indexB;
    tap();
    try {
      await Promise.all([
        setDoc(doc(db, 'Profiles', me.uid, 'lists', a.id), { order: orderB }, { merge: true }),
        setDoc(doc(db, 'Profiles', me.uid, 'lists', b.id), { order: orderA }, { merge: true }),
      ]);
    } catch {}
  };

  // ── Post actions ──



  const handleToggleComments = async (p: Post) => {
    selection();
    const next = await switchPostComments(p.id, commentsOnFor(p.commentsEnabled, authorCommentsEnabled));
    if (next === null) return;
    setPosts((prev) => prev.map((x) => x.id === p.id ? { ...x, commentsEnabled: next } : x));
  };

  // My own post: public, friends only, or only me. The server restamps who can read it after.
  const handleSetVisibility = async (p: Post, next: PostVisibility) => {
    selection();
    try {
      await setPostVisibility(p.id, next);
      setPosts((prev) => prev.map((x) => x.id === p.id ? { ...x, visibility: next } : x));
    } catch (e: any) { Alert.alert('Failed', e?.message ?? 'Try again.'); }
  };

  // ── Render helpers ──
  const initial = (displayName || resolvedUsername || '?')[0]?.toUpperCase() || '?';

  const renderListSection = () => {
    if (!isOwnProfile && lists.length === 0) return null;

    return (
      <View style={styles.section} onLayout={(e) => { listSectionY.current = e.nativeEvent.layout.y; }}>
        <View style={styles.sectionHeader}>
          <Text style={[styles.sectionTitle, { color: colors.text }]}>Lists</Text>
          {isOwnProfile && (
            <Pressable onPress={handleAddList} hitSlop={8}>
              <Text style={[styles.addBtn, { color: colors.primary }]}>+ Add List</Text>
            </Pressable>
          )}
        </View>

        {lists.length === 0 && isOwnProfile && (
          <Text style={[styles.emptyHint, { color: colors.subtle }]}>
            Lists let you put your recommendations in order for others to see. Tap + Add to make one.
          </Text>
        )}

        {lists.map((list, listIndex) => {
          const expanded = expandedListId === list.id;
          const visibleItems = expanded ? list.items : list.items.slice(0, LIST_LINES);
          const hasMore = list.items.length > LIST_LINES;
          const heldList = resolvedUid ? pendingUndo.get(`list:${resolvedUid}/${list.id}`) : undefined;
          if (heldList) {
            return (
              <UndoRow
                key={list.id}
                label={heldList.label}
                onUndo={() => undoPending(`list:${resolvedUid}/${list.id}`)}
                style={[styles.listCard, { borderColor: colors.border, backgroundColor: colors.inputBg, paddingVertical: 4 }]}
              />
            );
          }

          return (
            <Pressable
              key={list.id}
              onPress={() => {
                if (!isOwnProfile) return;
                const now = Date.now();
                if (now - listTapRef.current < 350) {
                  tap();
                  handleEditList(list);
                  listTapRef.current = 0;
                } else {
                  listTapRef.current = now;
                }
              }}
              onLongPress={() => { if (isOwnProfile) { tap(); handleEditList(list); } }}
              onLayout={(e) => { listCardY.current[list.id] = e.nativeEvent.layout.y; }}
              style={[styles.listCard, { borderColor: colors.border, backgroundColor: colors.inputBg }]}
            >
              <View style={styles.listCardHeader}>
                <Text style={[styles.listTitle, { color: colors.text }]}>{list.title}</Text>
                {isOwnProfile && (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    {lists.length > 1 && (
                      <View style={{ flexDirection: 'row', gap: 4 }}>
                        <Pressable
                          onPress={(e) => { e.stopPropagation(); swapLists(listIndex, listIndex - 1); }}
                          accessibilityRole="button"
                          accessibilityLabel="Move list up"
                          hitSlop={8}
                          style={[styles.reorderBtn, { opacity: listIndex === 0 ? 0.2 : 1 }]}
                          disabled={listIndex === 0}
                        >
                          <Text style={{ fontSize: 16, color: colors.subtle }}>▲</Text>
                        </Pressable>
                        <Pressable
                          onPress={(e) => { e.stopPropagation(); swapLists(listIndex, listIndex + 1); }}
                          accessibilityRole="button"
                          accessibilityLabel="Move list down"
                          hitSlop={8}
                          style={[styles.reorderBtn, { opacity: listIndex === lists.length - 1 ? 0.2 : 1 }]}
                          disabled={listIndex === lists.length - 1}
                        >
                          <Text style={{ fontSize: 16, color: colors.subtle }}>▼</Text>
                        </Pressable>
                      </View>
                    )}
                    <Pressable onPress={() => { tap(); setListMenuFor(list); }} hitSlop={10} style={{ padding: 4 }} accessibilityRole="button" accessibilityLabel="List options">
                      <Text style={{ fontSize: 18, color: colors.subtle }}>⋯</Text>
                    </Pressable>
                  </View>
                )}
              </View>

              {/* The same rows as a list inside a post (components/PostList), so a list looks
                  the same wherever it shows. */}
              <ListRows items={visibleItems} numbered={list.style === 'numbers'} />

              {hasMore && (
                <ExpandButton
                  label={expanded ? 'Show less' : `Show all ${list.items.length}`}
                  onPress={() => setExpandedListId(expanded ? null : list.id)}
                />
              )}

              {/* Suggestions, private to the owner and the suggester (components/ListSuggestions). */}
              {resolvedUid ? <ListSuggestions ownerUid={resolvedUid} listId={list.id} /> : null}
            </Pressable>
          );
        })}
      </View>
    );
  };

  const renderPost = (item: Post) => {
              // Deleted while on this screen: its Undo row, in its place (lib/pendingUndo).
              const held = pendingUndo.get(`post:${item.id}`);
              if (held) {
                return (
                  <UndoRow
                    label={held.label}
                    onUndo={() => undoPending(`post:${item.id}`)}
                    style={[styles.postContainer, { backgroundColor: colors.postBg, borderColor: colors.border, paddingVertical: 4 }]}
                  />
                );
              }
              const commentsVisible =
                commentsOnFor(item.commentsEnabled, item.authorCommentsEnabled);
              return (
                // The whole card opens the thread (inner pressables like the link and the menu
                // dots still win their own taps); profile posts used to be static, which read
                // as broken next to the tappable feed.
                <Pressable
                  onPress={() => { tap(); setOpenOn('post'); setSelectedPost(item); }}
                  style={({ pressed }) => [
                    styles.postContainer,
                    { backgroundColor: colors.postBg, borderColor: colors.border },
                    pressed && { opacity: 0.94 },
                  ]}
                >
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                    <View style={{ flex: 1 }}>
                      {item.title ? (
                        <Text style={[styles.postTitle, { color: colors.text }]} numberOfLines={2}>{item.title}</Text>
                      ) : null}
                    </View>
                    {!!me && (
                      <Pressable onPress={() => setMenuFor(item)} hitSlop={10} style={{ padding: 4 }} accessibilityRole="button" accessibilityLabel="Post options">
                        <Text style={{ fontSize: 18, color: colors.subtle }}>⋯</Text>
                      </Pressable>
                    )}
                  </View>

                  {parseListLink(item.url) ? (
                    // A post that shares a list draws the list itself (PostList, under the words);
                    // no link line (Brian, 2026-12-06).
                    null
                  ) : item.url ? (
                    <Pressable
                      onPress={() =>
                        Linking.openURL(
                          /^https?:\/\//i.test(item.url!) ? item.url! : `https://${item.url}`
                        )
                      }
                      style={{ marginBottom: 6 }}
                    >
                      <Text style={[styles.postLink, { color: colors.linkText }]} numberOfLines={1}>
                        {String(item.url).replace(/^https?:\/\//i, '')}
                      </Text>
                    </Pressable>
                  ) : null}

                  {item.content ? (
                  <LinkifiedText
                    text={item.content}
                    style={[styles.postContent, { color: colors.text }]}
                    linkColor={colors.linkText}
                  />
                  ) : null}
                  <PostList
                    url={item.url}
                    authorUid={resolvedUid}
                    postId={item.id}
                    takeSuggestions={item.takeSuggestions}
                    onCollapse={() => flatRef.current?.scrollToItem({ item, viewPosition: 0, animated: true })}
                  />

                  <View style={styles.postFooter}>
                    {commentsVisible ? (
                      <Pressable
                        onPress={() => { setOpenOn('comments'); setSelectedPost(item); }}
                        hitSlop={8}
                        style={({ pressed }) => [styles.viewCommentsBtn, pressed && { opacity: 0.7 }]}
                      >
                        <Text style={[styles.viewCommentsTxt, { color: colors.primary }]}>View comments</Text>
                      </Pressable>
                    ) : <View />}
                    <Text style={[styles.postDate, { color: colors.subtle }]}>
                      {item.createdAt.toLocaleString()}
                      {isOwnProfile ? ` · ${visibilityLabel(effectiveVisibility(item.visibility ?? 'friends', myProfile?.publicProfile === true))}` : ''}
                    </Text>
                  </View>
                </Pressable>
              );
  };

  // Pinned posts: the owner's picks, in their order, above Lists.
  const renderPinnedSection = () => {
    if (pinnedPosts.length === 0) return null;
    const shown = pinsOpen ? pinnedPosts : pinnedPosts.slice(0, PINS_SHOWN);
    return (
      <View style={{ marginBottom: 8 }}>
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: colors.text }]}>Pinned</Text>
        </View>
        {shown.map((p) => {
          const at = pinnedIds.indexOf(p.id);
          return (
            <View key={`pin:${p.id}`}>
              {renderPost(p)}
              {isOwnProfile && pinnedIds.length > 1 ? (
                <View style={styles.pinReorder}>
                  <Pressable onPress={() => swapPins(at, at - 1)} hitSlop={8} disabled={at === 0} style={[styles.reorderBtn, { opacity: at === 0 ? 0.2 : 1 }]} accessibilityLabel="Move pin up">
                    <Text style={{ fontSize: 16, color: colors.subtle }}>▲</Text>
                  </Pressable>
                  <Pressable onPress={() => swapPins(at, at + 1)} hitSlop={8} disabled={at === pinnedIds.length - 1} style={[styles.reorderBtn, { opacity: at === pinnedIds.length - 1 ? 0.2 : 1 }]} accessibilityLabel="Move pin down">
                    <Text style={{ fontSize: 16, color: colors.subtle }}>▼</Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          );
        })}
        {pinnedPosts.length > PINS_SHOWN ? (
          <ExpandButton
            label={pinsOpen ? 'Show less' : `Show all ${pinnedPosts.length}`}
            onPress={() => setPinsOpen((o) => !o)}
            style={{ marginHorizontal: 16 }}
          />
        ) : null}
      </View>
    );
  };

  // Complaints: their own tinted block under the posts, so it is plain you have left the posts.
  const renderComplaintsSection = () => {
    if (complaintRows.length === 0) return null;
    const shown = complaintsOpen ? complaintRows : complaintRows.slice(0, COMPLAINTS_SHOWN);
    const where = { feed: "In friends' feeds", profile: 'On your profile', hidden: 'Hidden from friends' } as const;
    return (
      <View style={[styles.complaintsBlock, { backgroundColor: COMPLAINT_RED + '14', borderColor: COMPLAINT_RED + '55' }]}>
        <Text style={[styles.sectionTitle, { color: COMPLAINT_RED }]}>🌶️ Complaints</Text>
        {shown.map((c) => pendingUndo.get(`complaint:${c.id}`) ? (
          <UndoRow
            key={`c:${c.id}`}
            label={pendingUndo.get(`complaint:${c.id}`)!.label}
            onUndo={() => undoPending(`complaint:${c.id}`)}
            style={[styles.complaintCard, { backgroundColor: colors.postBg, borderColor: COMPLAINT_RED + '66', paddingVertical: 4 }]}
          />
        ) : (
          <Pressable
            key={`c:${c.id}`}
            onPress={() => { if (c.post) { tap(); setSelectedPost(c.post); } }}
            style={[styles.complaintCard, { backgroundColor: colors.postBg, borderColor: COMPLAINT_RED + '66' }]}
          >
            <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
              <View style={{ flex: 1 }}>
                <Text style={styles.complaintPeppers}>{'🌶️'.repeat(Math.max(1, Math.min(4, Math.round(c.spice))))}</Text>
                {c.title ? <Text style={[styles.postTitle, { color: colors.text }]} numberOfLines={2}>{c.title}</Text> : null}
              </View>
              {isOwnProfile ? (
                <Pressable onPress={() => { tap(); setComplaintMenuFor(c); }} hitSlop={10} style={{ padding: 4 }} accessibilityLabel="Complaint options">
                  <Text style={{ fontSize: 18, color: colors.subtle }}>⋯</Text>
                </Pressable>
              ) : null}
            </View>
            {c.content ? <Text style={[styles.postContent, { color: colors.text }]} numberOfLines={6}>{c.content}</Text> : null}
            <View style={styles.postFooter}>
              <Text style={[styles.postDate, { color: COMPLAINT_RED, fontWeight: '700' }]}>{isOwnProfile ? where[c.visibility] : ''}</Text>
              <Text style={[styles.postDate, { color: colors.subtle }]}>{c.createdAt ? c.createdAt.toLocaleDateString() : ''}</Text>
            </View>
          </Pressable>
        ))}
        {complaintRows.length > COMPLAINTS_SHOWN ? (
          <ExpandButton
            label={complaintsOpen ? 'Show less' : `Show all ${complaintRows.length}`}
            onPress={() => setComplaintsOpen((o) => !o)}
            color={COMPLAINT_RED}
          />
        ) : null}
      </View>
    );
  };

  const renderHeader = () => (
    <View>
      {/* Hero section */}
      <View ref={heroTarget} collapsable={false} style={styles.hero}>
        <Pressable onPress={isOwnProfile ? () => { selection(); setShowColorPicker((v) => !v); } : undefined} disabled={!isOwnProfile}>
          <View style={[styles.heroAvatar, { backgroundColor: profileColor }]}>
            <Text style={styles.heroInitial}>{initial}</Text>
          </View>
        </Pressable>
        {editingDisplayName ? (
          <View style={styles.displayNameEditWrap}>
            <TextInput
              ref={displayNameInputRef}
              style={[styles.displayNameInput, { borderColor: colors.border, color: colors.text }]}
              placeholder="Display name (or empty for username)"
              placeholderTextColor={colors.subtle}
              value={displayNameDraft}
              onChangeText={setDisplayNameDraft}
              maxLength={40}
            />
            <View style={styles.bioActions}>
              <Pressable onPress={() => { tap(); setEditingDisplayName(false); }} style={[styles.bioCancelBtn, { backgroundColor: colors.inputBg }]}>
                <Text style={[styles.bioCancelTxt, { color: colors.subtle }]}>Cancel</Text>
              </Pressable>
              <Pressable onPress={handleSaveDisplayName} style={[styles.bioSaveBtn, { backgroundColor: colors.primary }]}>
                <Text style={styles.bioSaveTxt}>Save</Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <Pressable onPress={isOwnProfile ? handleEditDisplayName : undefined} disabled={!isOwnProfile}>
            <Text style={[styles.heroDisplayName, { color: colors.text }]} numberOfLines={1} ellipsizeMode="tail">{displayName || resolvedUsername}</Text>
            {isOwnProfile && <Text style={[styles.bioEditHint, { color: colors.subtle, textAlign: 'center' }]}>Tap to edit</Text>}
          </Pressable>
        )}
        {!editingDisplayName && displayName && resolvedUsername && displayName !== resolvedUsername && (
          <Text style={[styles.heroUsername, { color: colors.subtle }]} numberOfLines={1} ellipsizeMode="tail">@{resolvedUsername}</Text>
        )}
        {!editingDisplayName && targetPublic && followerLabel(followerCount) ? (
          <Text style={[styles.heroUsername, { color: colors.subtle }]}>{followerLabel(followerCount)}</Text>
        ) : null}

        {/* Follow: public profiles only (both sides), and not for someone already a friend. Their
            posts then show in my feed. */}
        {canFollow && following !== null ? (
          <Pressable
            onPress={toggleFollow}
            disabled={followBusy}
            style={({ pressed }) => [
              styles.followBtn,
              following
                ? { backgroundColor: colors.inputBg, borderColor: colors.border }
                : { backgroundColor: colors.primary, borderColor: colors.primary },
              pressed && { opacity: 0.85 },
            ]}
            accessibilityRole="button"
            accessibilityLabel={following ? `Unfollow ${resolvedUsername}` : `Follow ${resolvedUsername}`}
          >
            {followBusy
              ? <ActivityIndicator size="small" color={following ? colors.text : '#fff'} />
              : <Text style={[styles.followTxt, { color: following ? colors.text : '#fff' }]}>{following ? 'Following' : 'Follow'}</Text>}
          </Pressable>
        ) : null}

        {/* Color picker, own profile only, shown on avatar tap */}
        {isOwnProfile && showColorPicker && (
          <View style={styles.colorRow}>
            {PROFILE_COLORS.map((c) => (
              <Pressable
                key={c}
                onPress={() => handleColorChange(c)}
                style={[
                  styles.colorDot,
                  { backgroundColor: c },
                  c === profileColor && [styles.colorDotActive, { borderColor: colors.text }],
                ]}
              />
            ))}
          </View>
        )}
      </View>

      {/* Bio section */}
      {(bio || isOwnProfile) && (
        <View ref={bioTarget} collapsable={false} style={styles.bioSection}>
          {editingBio ? (
            <View style={styles.bioEditWrap}>
              <TextInput
                ref={bioInputRef}
                style={[styles.bioInput, { borderColor: colors.border, color: colors.text }]}
                placeholder="Write a short bio..."
                placeholderTextColor={colors.subtle}
                value={bioDraft}
                onChangeText={setBioDraft}
                multiline
                maxLength={300}
              />
              <View style={styles.bioActions}>
                <Pressable onPress={() => { tap(); setEditingBio(false); }} style={[styles.bioCancelBtn, { backgroundColor: colors.inputBg }]}>
                  <Text style={[styles.bioCancelTxt, { color: colors.subtle }]}>Cancel</Text>
                </Pressable>
                <Pressable onPress={handleSaveBio} style={[styles.bioSaveBtn, { backgroundColor: colors.primary }]}>
                  <Text style={styles.bioSaveTxt}>Save</Text>
                </Pressable>
              </View>
            </View>
          ) : bio ? (
            <Pressable onPress={isOwnProfile ? handleEditBio : undefined} disabled={!isOwnProfile}>
              <Text style={[styles.bioText, { color: colors.text }]}>{bio}</Text>
              {isOwnProfile && <Text style={[styles.bioEditHint, { color: colors.subtle }]}>Tap to edit</Text>}
            </Pressable>
          ) : isOwnProfile ? (
            <Pressable onPress={handleEditBio}>
              <Text style={[styles.bioPlaceholder, { color: colors.subtle }]}>Add a bio...</Text>
            </Pressable>
          ) : null}
        </View>
      )}

      {/* Pinned posts, then Lists */}
      {renderPinnedSection()}
      {renderListSection()}

      {/* Posts header */}
      <View style={styles.section}>
        <Text style={[styles.sectionTitle, { color: colors.text }]}>Posts</Text>
      </View>
      {posts.length === 0 && (
        <Text style={[styles.emptyHint, { color: colors.subtle }]}>
          {isOwnProfile ? "Your post history will show up here once you share something." : "No posts yet."}
        </Text>
      )}
    </View>
  );

  return (
    <>
      <SafeAreaView style={[styles.safe, { backgroundColor: colors.bg }]} edges={['top', 'left', 'right']}>
        {/* Header */}
        <View style={[styles.header, { borderBottomColor: colors.border, backgroundColor: colors.headerBg }]}>
          {/* A profile opened straight from a link has nothing behind it. */}
          <Pressable onPress={() => { tap(); if (router.canGoBack()) router.back(); else goTab('/home'); }} hitSlop={12} style={styles.backBtn} accessibilityRole="button" accessibilityLabel="Back">
            <Text style={[styles.backArrow, { color: colors.primary }]}>&#8249;</Text>
          </Pressable>
          <Text style={[styles.headerTitle, { color: colors.text }]} numberOfLines={1}>
            {displayName || resolvedUsername || (loading ? '' : String(username))}
          </Text>
          {/* Share: public profiles only. The link opens the profile's page on waldgrave.com. */}
          {targetPublic && resolvedUsername && !notFound ? (
            <Pressable
              onPress={async () => {
                tap();
                if ((await shareProfileLink(resolvedUsername)) === 'copied') Alert.alert('Link copied');
              }}
              hitSlop={12}
              style={styles.backBtn}
              accessibilityRole="button"
              accessibilityLabel="Share"
            >
              <MaterialCommunityIcons name="export-variant" size={22} color={colors.primary} />
            </Pressable>
          ) : (
            <View style={styles.backBtn} />
          )}
        </View>

        {loading ? (
          <ProfileSkeleton skeletonColor={colors.skeleton} />
        ) : loadError ? (
          <View style={styles.center}>
            <Text style={{ fontSize: 36, marginBottom: 8, color: colors.text }}>📡</Text>
            <Text style={[styles.emptyText, { color: colors.subtle }]}>
              {online ? "Couldn't load this profile" : "No internet connection"}
            </Text>
            <Text style={{ color: colors.subtle, fontSize: 13, marginTop: 4 }}>
              {online
                ? "Something went wrong. Try again in a moment."
                : "Can't load this profile right now. Check your connection and try again."}
            </Text>
          </View>
        ) : notFound ? (
          <View style={styles.center}>
            <Text style={{ fontSize: 36, marginBottom: 8, color: colors.text }}>?</Text>
            <Text style={[styles.emptyText, { color: colors.subtle }]}>User not found</Text>
            <Text style={{ color: colors.subtle, fontSize: 13, marginTop: 4 }}>
              This profile doesn&apos;t exist or may have been removed.
            </Text>
          </View>
        ) : (
          <FlatList
            ref={flatRef}
            data={regularPosts.slice(0, postsShown)}
            keyExtractor={(item) => item.id}
            contentContainerStyle={[styles.list, { backgroundColor: colors.bg }]}
            keyboardShouldPersistTaps="handled"
            // Call renderHeader() to pass a JSX element instead of a function
            // reference. With a function, FlatList sees a new component identity
            // every render and unmounts/remounts the entire header subtree,
            // which in turn nukes TextInput focus on every keystroke and
            // detaches the Save/Cancel Pressable handlers. Passing an element
            // lets React reconcile in place: TextInput keeps its instance and
            // focus persists.
            ListHeaderComponent={renderHeader()}
            ListEmptyComponent={
              <View style={{ alignItems: 'center', paddingVertical: 32, paddingHorizontal: 20 }}>
                {postsLoading && online ? <ActivityIndicator color={colors.subtle} /> : (
                <Text style={{ fontSize: 15, color: colors.subtle }}>
                  {online ? "No posts yet" : "Can't load posts. No internet connection."}
                </Text>
                )}
              </View>
            }
            extraData={pendingUndo}
            renderItem={({ item }) => renderPost(item)}
            ListFooterComponent={
              <View>
                {regularPosts.length > postsShown || hasMore ? (
                  <ExpandButton
                    label="See more"
                    loading={loadingMore}
                    onPress={() => { setPostsShown((n) => n + POSTS_SHOWN); if (hasMore) void loadMore(); }}
                    style={{ marginHorizontal: 16, marginBottom: 8 }}
                  />
                ) : null}
                {renderComplaintsSection()}
              </View>
            }
          />
        )}
      </SafeAreaView>

      {/* Comments modal */}
      <Modal
        visible={!!selectedPost}
        animationType="fade"
        transparent
        onRequestClose={() => setSelectedPost(null)}
      >
        {selectedPost && (
          <PostComments post={selectedPost} openOn={openOn} onClose={() => setSelectedPost(null)} />
        )}
      </Modal>

      {/* List editor modal */}
      <Modal
        visible={!!editingList}
        animationType="slide"
        transparent
        onRequestClose={() => setEditingList(null)}
      >
        <View style={[styles.modalBackdrop, { backgroundColor: colors.backdrop, paddingTop: insets.top + 8, paddingBottom: keyboardHeight }]}>
            <View style={[styles.modalCard, { backgroundColor: colors.card, maxHeight: '100%', paddingBottom: keyboardHeight > 0 ? 0 : Math.max(insets.bottom, 16) }]}>
              <View style={styles.modalHeaderRow}>
                <Pressable
                  onPress={() => { tap(); Keyboard.dismiss(); setEditingList(null); }}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel="Close"
                  style={styles.modalHeaderSideLeft}
                >
                  <Text style={[styles.modalCloseTxt, { color: colors.subtle }]}>✕</Text>
                </Pressable>
                <Text style={[styles.modalTitle, { color: colors.text }]}>
                  {editingList?.id ? 'Edit List' : 'New List'}
                </Text>
                <View style={styles.modalHeaderSide} />
              </View>

              <TextInput
                style={[styles.modalInput, { borderColor: colors.border, color: colors.text, backgroundColor: colors.inputBg }]}
                placeholder="List title"
                placeholderTextColor={colors.subtle}
                value={editTitle}
                onChangeText={setEditTitle}
                maxLength={100}
              />

              <ScrollView
                style={styles.editItemsScroll}
                keyboardShouldPersistTaps="handled"
                ref={editScrollRef}
                onContentSizeChange={() => {
                  if (lastInputFocusedRef.current) {
                    editScrollRef.current?.scrollToEnd({ animated: true });
                  }
                }}
              >
                {editItems.map((item, i) => item.removed ? (
                  <UndoRow
                    key={i}
                    label={`Removed ${quoteOf(item.text, 'item')}`}
                    onUndo={() => setEditItems((prev) => prev.map((x, j) => (j === i ? { ...x, removed: false } : x)))}
                    style={[styles.editItemRow, { borderBottomColor: colors.border, alignItems: 'center' }]}
                  />
                ) : (
                  <View key={i} style={[styles.editItemRow, { borderBottomColor: colors.border }]}>
                    {/* Reorder arrows */}
                    <View style={styles.reorderBtns}>
                      <Pressable
                        onPress={() => { if (i === 0) return; tap(); setEditItems((prev) => { const next = [...prev]; [next[i - 1], next[i]] = [next[i], next[i - 1]]; return next; }); }}
                        hitSlop={10}
                        accessibilityRole="button"
                        accessibilityLabel="Move item up"
                        style={[styles.reorderBtn, { opacity: i === 0 ? 0.2 : 1 }]}
                      >
                        <Text style={{ fontSize: 20, color: colors.subtle }}>▲</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => { if (i === editItems.length - 1) return; tap(); setEditItems((prev) => { const next = [...prev]; [next[i], next[i + 1]] = [next[i + 1], next[i]]; return next; }); }}
                        hitSlop={10}
                        accessibilityRole="button"
                        accessibilityLabel="Move item down"
                        style={[styles.reorderBtn, { opacity: i === editItems.length - 1 ? 0.2 : 1 }]}
                      >
                        <Text style={{ fontSize: 20, color: colors.subtle }}>▼</Text>
                      </Pressable>
                    </View>
                    <View style={{ flex: 1, gap: 6 }}>
                      <TextInput
                        style={[styles.modalInput, { borderColor: colors.border, color: colors.text, backgroundColor: colors.inputBg }]}
                        placeholder="Item text"
                        placeholderTextColor={colors.subtle}
                        value={item.text}
                        onChangeText={(v) => updateEditItem(i, 'text', v)}
                        multiline
                        onFocus={() => {
                          lastInputFocusedRef.current = i >= editItems.length - 1;
                          if (i >= editItems.length - 1) {
                            setTimeout(() => editScrollRef.current?.scrollToEnd({ animated: true }), 100);
                            setTimeout(() => editScrollRef.current?.scrollToEnd({ animated: true }), 350);
                          }
                        }}
                        onBlur={() => { lastInputFocusedRef.current = false; }}
                      />
                      <TextInput
                        style={[styles.modalInput, { borderColor: colors.border, color: colors.text, backgroundColor: colors.inputBg }]}
                        placeholder="Link (optional)"
                        placeholderTextColor={colors.subtle}
                        value={item.link || ''}
                        onChangeText={(v) => updateEditItem(i, 'link', v)}
                        autoCapitalize="none"
                        keyboardType="url"
                        onFocus={() => {
                          lastInputFocusedRef.current = i >= editItems.length - 1;
                          if (i >= editItems.length - 1) {
                            setTimeout(() => editScrollRef.current?.scrollToEnd({ animated: true }), 100);
                            setTimeout(() => editScrollRef.current?.scrollToEnd({ animated: true }), 350);
                          }
                        }}
                        onBlur={() => { lastInputFocusedRef.current = false; }}
                      />
                    </View>
                    <Pressable onPress={() => removeEditItem(i)} hitSlop={8} style={styles.removeItemBtn} accessibilityRole="button" accessibilityLabel="Remove item">
                      <Text style={{ color: colors.error, fontWeight: '700', fontSize: 18 }}>x</Text>
                    </Pressable>
                  </View>
                ))}

                <Pressable onPress={addEditItem} style={styles.addItemBtn}>
                  <Text style={[styles.addItemTxt, { color: colors.primary }]}>+ Add item</Text>
                </Pressable>
              </ScrollView>

              {keyboardHeight > 0 ? (
                <View style={[styles.kbAccessoryBar, { backgroundColor: colors.inputBg, borderTopColor: colors.border }]}>
                  <Pressable
                    onPress={() => { tap(); Keyboard.dismiss(); }}
                    hitSlop={10}
                    style={styles.kbDoneBtn}
                  >
                    <Text style={[styles.kbDoneTxt, { color: colors.primary }]}>Done</Text>
                  </Pressable>
                </View>
              ) : (
                <View style={styles.modalActions}>
                  <Pressable onPress={() => { tap(); setEditingList(null); }} style={[styles.modalCancelBtn, { borderColor: colors.border }]}>
                    <Text style={[styles.modalCancelTxt, { color: colors.subtle }]}>Cancel</Text>
                  </Pressable>
                  <Pressable onPress={handleSaveList} disabled={savingList} style={[styles.modalSaveBtn, { backgroundColor: colors.primary }, savingList && { opacity: 0.5 }]}>
                    {savingList ? <ActivityIndicator color="#fff" /> : <Text style={styles.modalSaveTxt}>Save</Text>}
                  </Pressable>
                </View>
              )}
            </View>
          </View>
      </Modal>

      {/* A post's ⋯: the same rows on every screen (components/PostMenu), on anyone's profile. */}
      {(() => {
        const p = menuFor;
        const actPost = p ? { id: p.id, authorUid: resolvedUid || '', authorName: displayName || resolvedUsername || null, title: p.title, content: p.content, url: p.url } : null;
        return (
          <PostMenu
            visible={!!p}
            onClose={() => setMenuFor(null)}
            mine={isOwnProfile}
            onShare={actPost && p?.visibility !== 'me' ? () => { sharePost(actPost); } : undefined}
            onEdit={p ? () => setEditingPost(p) : undefined}
            pin={p ? { label: pinnedIds.includes(p.id) ? 'Unpin from profile' : 'Pin to profile', onPress: () => togglePin(p) } : undefined}
            comments={p ? { label: commentsRowLabel(commentsOnFor(p.commentsEnabled, authorCommentsEnabled)), onPress: () => handleToggleComments(p) } : undefined}
            visibility={p && !p.complaint ? { current: p.visibility ?? 'friends', isPublicAuthor: myProfile?.publicProfile === true, onPick: (v) => handleSetVisibility(p, v) } : undefined}
            onDelete={actPost ? () => deletePost(actPost, undoOwner, () => {
              setPosts((prev) => prev.filter((x) => x.id !== actPost.id));
              unpinGone(actPost.id);
            }) : undefined}
            onReport={actPost ? () => reportPost(actPost) : undefined}
            onBlock={actPost && resolvedUid ? () => blockAuthor(actPost) : undefined}
          />
        );
      })()}

      {/* Complaint menu modal (own profile) */}
      <Modal visible={!!complaintMenuFor} animationType="fade" transparent onRequestClose={() => setComplaintMenuFor(null)}>
        <Pressable style={[styles.menuBackdrop, { backgroundColor: colors.backdrop }]} onPress={() => { tap(); setComplaintMenuFor(null); }}>
          <Pressable style={[styles.menuSheet, { backgroundColor: colors.card }]} onPress={(e) => e.stopPropagation()}>
            {complaintMenuFor?.visibility !== 'hidden' ? (
              <Pressable style={styles.menuRow} onPress={() => { const c = complaintMenuFor; setComplaintMenuFor(null); if (c) hideComplaint(c); }}>
                <Text style={[styles.menuText, { color: colors.error }]}>Hide from friends</Text>
              </Pressable>
            ) : null}
            {/* No Only me / Friends only / Public here: a complaint's reach was picked in the
                complaint panel (profile, feeds, hidden), and "Hide from friends" above is the one
                way to pull it back. Two controls for one thing would fight. */}
            {complaintMenuFor?.url ? (
              <Pressable style={styles.menuRow} onPress={() => { const c = complaintMenuFor; setComplaintMenuFor(null); if (c?.url) Linking.openURL(c.url); }}>
                <Text style={[styles.menuText, { color: colors.text }]}>Open on the Universal Complaint System</Text>
              </Pressable>
            ) : null}
            <Pressable style={styles.menuRow} onPress={() => { const c = complaintMenuFor; setComplaintMenuFor(null); if (c) deleteComplaint(c); }}>
              <Text style={[styles.menuText, { color: colors.error }]}>Delete</Text>
            </Pressable>
            <Pressable style={[styles.menuRow, { borderTopWidth: 1, borderTopColor: colors.border }]} onPress={() => { tap(); setComplaintMenuFor(null); }}>
              <Text style={[styles.menuText, { color: colors.subtle }]}>Cancel</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      {/* A list opened from a list link: the whole list in a card over the profile. */}
      <ListViewModal list={viewList} onClose={() => setViewList(null)} />

      {/* List menu modal */}
      <Modal visible={!!listMenuFor} animationType="fade" transparent onRequestClose={() => setListMenuFor(null)}>
        <Pressable style={[styles.menuBackdrop, { backgroundColor: colors.backdrop }]} onPress={() => { tap(); setListMenuFor(null); }}>
          <Pressable style={[styles.menuSheet, { backgroundColor: colors.card }]} onPress={(e) => e.stopPropagation()}>
            <Pressable style={styles.menuRow} onPress={() => { const l = listMenuFor; setListMenuFor(null); if (l) handleEditList(l); }}>
              <Text style={[styles.menuText, { color: colors.text }]}>Edit list</Text>
            </Pressable>
            {/* Opens New Post with this list as its link (app/create-post.tsx). */}
            <Pressable style={styles.menuRow} onPress={() => {
              const l = listMenuFor;
              tap();
              setListMenuFor(null);
              if (l) router.push({ pathname: '/create-post', params: { listId: l.id, listTitle: l.title } });
            }}>
              <Text style={[styles.menuText, { color: colors.text }]}>Post list</Text>
            </Pressable>
            <Pressable style={styles.menuRow} onPress={async () => {
              const l = listMenuFor;
              if (!l || !me) return;
              const newStyle = l.style === 'numbers' ? 'bullets' : 'numbers';
              tap();
              setListMenuFor(null);
              try {
                await setDoc(doc(db, 'Profiles', me.uid, 'lists', l.id), { style: newStyle }, { merge: true });
              } catch {
                Alert.alert("That didn't save", 'Check your connection and try again.');
              }
            }}>
              <Text style={[styles.menuText, { color: colors.text }]}>
                Switch to {listMenuFor?.style === 'numbers' ? 'bullets' : 'numbers'}
              </Text>
            </Pressable>
            {/* Who sees this list (lib/listVisibility); same rows as a post's ⋯. */}
            {listMenuFor ? (
              <View style={{ paddingHorizontal: 16 }}>
              <VisibilityMenuRows
                heading="Who sees this list"
                current={listMenuFor.visibility}
                isPublicAuthor={myProfile?.publicProfile === true}
                onPick={(next) => {
                  const l = listMenuFor;
                  selection();
                  setListMenuFor(null);
                  if (!me || !l) return;
                  setLists((prev) => prev.map((x) => (x.id === l.id ? { ...x, visibility: next } : x)));
                  setListVisibility(me.uid, l.id, next).catch(() => {
                    setLists((prev) => prev.map((x) => (x.id === l.id ? { ...x, visibility: l.visibility } : x)));
                    Alert.alert("That didn't save", 'Check your connection and try again.');
                  });
                }}
                textColor={colors.text}
                subtleColor={colors.subtle}
                accentColor={colors.primary}
              />
              </View>
            ) : null}
            <Pressable style={styles.menuRow} onPress={() => { const l = listMenuFor; setListMenuFor(null); if (l) handleDeleteList(l); }}>
              <Text style={[styles.menuText, { color: colors.error }]}>Delete list</Text>
            </Pressable>
            <Pressable style={[styles.menuRow, { borderTopWidth: 1, borderTopColor: colors.border }]} onPress={() => { tap(); setListMenuFor(null); }}>
              <Text style={[styles.menuText, { color: colors.subtle }]}>Cancel</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      <EditPostModal
        post={editingPost}
        onClose={() => setEditingPost(null)}
        onSaved={(id, next) => setPosts((prev) => prev.map((x) => (x.id === id ? { ...x, ...next } : x)))}
      />
    </>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  backBtn: { width: 36, alignItems: 'center' },
  backArrow: { fontSize: 32, fontWeight: '300', lineHeight: 36 },
  headerTitle: {
    flex: 1,
    fontSize: 18,
    fontWeight: '800',
    textAlign: 'center',
  },

  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  emptyText: { fontSize: 15 },

  // ── Hero ──
  hero: {
    alignItems: 'center',
    paddingVertical: 24,
    paddingHorizontal: 16,
  },
  heroAvatar: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  heroInitial: {
    color: '#fff',
    fontSize: 30,
    fontWeight: '800',
  },
  heroDisplayName: {
    fontSize: 24,
    fontWeight: '800',
  },
  heroUsername: {
    fontSize: 15,
    marginTop: 2,
  },

  // ── Display name editor ──
  displayNameEditWrap: {
    width: '100%',
    paddingHorizontal: 24,
    marginTop: 4,
  },
  displayNameInput: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 16,
    textAlign: 'center',
  },

  // ── Color picker ──
  colorRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    marginTop: 16,
  },
  colorDot: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  colorDotActive: {
    borderWidth: 3,
  },

  // ── Bio ──
  bioSection: {
    alignItems: 'center',
    paddingHorizontal: 24,
    paddingBottom: 16,
  },
  bioText: {
    fontSize: 15,
    textAlign: 'center',
    lineHeight: 22,
  },
  bioEditHint: {
    fontSize: 11,
    textAlign: 'center',
    marginTop: 4,
  },
  bioPlaceholder: {
    fontSize: 15,
    fontStyle: 'italic',
    textAlign: 'center',
  },
  bioEditWrap: {
    width: '100%',
  },
  bioInput: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 15,
    textAlign: 'center',
    minHeight: 60,
  },
  bioActions: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 12,
    marginTop: 10,
  },
  bioCancelBtn: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 10,
  },
  bioCancelTxt: { fontWeight: '700' },
  bioSaveBtn: {
    paddingHorizontal: 20,
    paddingVertical: 8,
    borderRadius: 10,
  },
  bioSaveTxt: { fontWeight: '700', color: '#fff' },
  followBtn: { marginTop: 12, minWidth: 124, height: 38, paddingHorizontal: 18, borderRadius: 19, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  followTxt: { fontSize: 15, fontWeight: '800' },

  // ── Sections ──
  section: {
    paddingHorizontal: 16,
    marginBottom: 8,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  addBtn: {
    fontWeight: '700',
    fontSize: 14,
  },
  emptyHint: {
    fontSize: 13,
    fontStyle: 'italic',
    marginBottom: 12,
  },

  // ── List cards ──
  listCard: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    marginBottom: 10,
  },
  listCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  listTitle: {
    fontSize: 15,
    fontWeight: '700',
    flex: 1,
  },
  listAction: {
    fontWeight: '600',
    fontSize: 13,
  },

  // ── Posts ──
  list: { paddingBottom: 40 },

  postContainer: {
    marginBottom: 16,
    marginHorizontal: 16,
    padding: 16,
    borderRadius: 8,
    borderWidth: 1,
  },
  postTitle: { fontSize: 16, fontWeight: '700', marginBottom: 6 },
  postLink: { textDecorationLine: 'underline', fontWeight: '600', marginBottom: 6 },
  postContent: { marginBottom: 8, marginTop: 4 },
  postFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  postDate: { fontSize: 12 },
  viewCommentsBtn: { paddingVertical: 2 },
  viewCommentsTxt: { fontSize: 13, fontWeight: '600' },

  endTxt: { textAlign: 'center', fontSize: 13, paddingVertical: 20 },

  // ── List editor modal ──
  modalBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    paddingHorizontal: 20,
    paddingTop: 20,
  },
  modalCard: {
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 0,
    overflow: 'hidden',
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 16,
    textAlign: 'center',
  },
  modalHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  modalHeaderSide: {
    minWidth: 32,
    alignItems: 'flex-end',
    paddingVertical: 4,
  },
  modalHeaderSideLeft: {
    minWidth: 32,
    alignItems: 'flex-start',
    paddingVertical: 4,
  },
  modalCloseTxt: {
    fontSize: 22,
    fontWeight: '600',
  },
  modalInput: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
  },
  editItemRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    marginTop: 12,
    paddingBottom: 12,
    borderBottomWidth: 1,
  },
  pinReorder: { flexDirection: 'row', justifyContent: 'flex-end', gap: 4, marginTop: -10, marginBottom: 8, marginRight: 20 },
  complaintsBlock: { marginTop: 8, marginHorizontal: 10, marginBottom: 24, padding: 12, borderRadius: 16, borderWidth: 1 },
  complaintCard: { marginTop: 10, padding: 14, borderRadius: 12, borderWidth: 1 },
  complaintPeppers: { fontSize: 12, marginBottom: 2 },
  reorderBtns: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    paddingTop: 8,
  },
  reorderBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  removeItemBtn: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 6,
  },
  addItemBtn: {
    paddingVertical: 10,
    alignItems: 'center',
  },
  addItemTxt: {
    fontWeight: '700',
    fontSize: 14,
  },
  // ── edit-post modal header (Cancel / title / Save, always above the keyboard) ──
  editPostHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  editPostHeaderBtn: { minWidth: 60 },
  editPostHeaderBtnRight: { alignItems: 'flex-end' },
  editPostSaveTxt: { fontWeight: '800', fontSize: 16 },
  kbDismissBtn: { alignSelf: 'flex-end', marginTop: 10 },

  modalActions: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 16,
  },
  modalCancelBtn: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  modalCancelTxt: {
    fontWeight: '600',
    fontSize: 15,
  },
  modalSaveBtn: {
    flex: 1,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  modalSaveTxt: {
    color: '#fff',
    fontWeight: '700',
    fontSize: 15,
  },
  editItemsScroll: {
    flexGrow: 0,
    flexShrink: 1,
  },
  kbAccessoryBar: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 8,
    marginHorizontal: -20,
  },
  kbDoneBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  kbDoneTxt: {
    fontSize: 16,
    fontWeight: '700',
  },

  // ── Post menu ──
  menuBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  menuSheet: {
    borderTopLeftRadius: 14,
    borderTopRightRadius: 14,
    paddingVertical: 4,
    paddingBottom: 30,
  },
  menuRow: {
    paddingVertical: 14,
    paddingHorizontal: 16,
  },
  menuText: {
    fontSize: 16,
    textAlign: 'center',
    fontWeight: '500',
  },
});
