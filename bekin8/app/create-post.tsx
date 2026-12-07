// app/create-post.tsx
import { goTab } from '../lib/nav';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ComplaintPanel, ComplaintReview, ComplaintSwitchRow } from '../components/ucs/ComplaintMode';
import { Celebration } from '../components/ucs/Rudy';
import { MIN_WORDS, readComplaint } from '../lib/ucs/read';
import { makeNameShuffler, ucsAnalyze, ucsName, ucsSubmit, type Analysis, type ComplaintVisibility, type Submitted } from '../lib/ucs/api';
import {
  Switch,
  View,
  Text,
  TextInput,
  TextInputProps,
  Pressable,
  StyleSheet,
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  ActivityIndicator,
  Keyboard,
  Animated,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { buildListUrl } from '../lib/outsideLinks';
import ListViewModal, { type ViewableList } from '../components/ListViewModal';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { auth, db } from '../firebase.config';
import { collection, addDoc, doc, getDoc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import BottomBar from '@/components/BottomBar';
import { SCREEN_PAD } from '@/components/ui/layout';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../providers/AuthProvider';
import { useTheme } from '../providers/ThemeProvider';
import { tap, press } from '../utils/haptics';
import TutorialButton from '../components/tutorial/TutorialButton';
import IntroCard, { FEED_PAGES, type IntroPage } from '../components/tutorial/IntroCard';

// What the bonus posts button says. The rule is functions/src/dailyBonusAccrual.ts: every 2 days
// with no post banks one, up to 3. The stance is Brian's (2026-12-03); the sentences are a draft.
const PACE_PAGES: IntroPage[] = [
  {
    title: '1 post every other day',
    body: [
      'BeKin does not condone posting to social media every day, let alone more. So you get 1 post every other day.',
      'Bonus posts are for the days in between. Spend your time out in the world: every 2 days you go without posting banks one, up to 3.',
    ],
  },
];
import { Ionicons } from '@expo/vector-icons';
import { useTourTarget } from '../providers/TourProvider';
import FloatField from '../components/FloatField';
import { effectiveVisibility, loadVisibilityPref, saveVisibilityPref, visibilityOptions, type PostVisibility } from '../lib/postVisibility';

// BottomBar's row is 64pt; its bottom padding (max(insets.bottom, 8)) is added at the call site.
const BOTTOM_BAR_HEIGHT = 64;
const DRAFT_KEY = '@bekin_post_draft';
// Who saw their last complaint. Remembered for next time, EXCEPT friends' feeds: that one is never
// the starting choice (Brian: putting a complaint in friends' feeds must be a conscious act each time).
const COMPLAINT_VIS_KEY = '@bekin_complaint_visibility';

// ─── Screen ─────────────────────────────────────────────────────────────────
export default function CreatePostScreen() {
  const router = useRouter();
  // POSTING A LIST (the ... on one of my lists, "Post list"): the title starts as the list's
  // title, and the link line is the list itself. The words are left for the author to write, or
  // not: a list post may go out with none. It is its own post, so it neither reads nor
  // overwrites the draft of an ordinary post in progress.
  const listParams = useLocalSearchParams<{ listId?: string; listTitle?: string }>();
  const listId = typeof listParams.listId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(listParams.listId) ? listParams.listId : null;
  const listTitle = typeof listParams.listTitle === 'string' ? listParams.listTitle : '';
  // The list itself, read fresh, for the preview behind the link row.
  const [listData, setListData] = useState<ViewableList | null>(null);
  const [listPreviewOpen, setListPreviewOpen] = useState(false);
  // Opt-in (Brian, 2026-12-06): readers can suggest additions under the post and vote on them
  // (components/ListSuggestions). Off by default.
  const [takeSuggestions, setTakeSuggestions] = useState(false);
  useEffect(() => {
    const uid = auth.currentUser?.uid;
    if (!listId || !uid) return;
    let live = true;
    getDoc(doc(db, 'Profiles', uid, 'lists', listId)).then((snap) => {
      const d = snap.data() as any;
      if (!live || !d) return;
      setListData({
        title: d.title || listTitle,
        items: Array.isArray(d.items) ? d.items : [],
        style: d.style === 'numbers' ? 'numbers' : 'bullets',
      });
    }).catch(() => {});
    return () => { live = false; };
  }, [listId]);
  const insets = useSafeAreaInsets();
  const { profile, profileLoaded } = useAuth();
  const { colors } = useTheme();

  // Floating dismiss-keyboard icon (the old iOS InputAccessoryView Done bars render blank on
  // the new architecture). iOS keeps its keyboard over the window, so the icon offsets by the
  // tracked keyboard height; Android resizes the window, so it sits at the window bottom.
  const [kbVisible, setKbVisible] = useState(false);
  const [kbHeight, setKbHeight] = useState(0);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', (e) => { setKbVisible(true); setKbHeight(e.endCoordinates?.height ?? 0); });
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => { setKbVisible(false); setKbHeight(0); });
    return () => { show.remove(); hide.remove(); };
  }, []);

  const [title, setTitle]           = useState('');
  const [link, setLink]             = useState('');
  const [content, setContent]       = useState('');
  const [draftLoaded, setDraftLoaded] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [bonusPosts, setBonusPosts] = useState<number>(3);
  const [rateLimitInfo, setRateLimitInfo] = useState<{
    limited: boolean;
    availableDay: string;
  } | null>(null);
  const [checkingLimit, setCheckingLimit] = useState(true);
  // The count is the only thing on this screen that says a bonus post went: it gives a small
  // pulse when it changes.
  const bonusPulse = useRef(new Animated.Value(1)).current;
  const lastBonus = useRef<number | null>(null);
  useEffect(() => {
    if (lastBonus.current !== null && lastBonus.current !== bonusPosts) {
      Animated.sequence([
        Animated.timing(bonusPulse, { toValue: 1.35, duration: 140, useNativeDriver: true }),
        Animated.spring(bonusPulse, { toValue: 1, friction: 4, useNativeDriver: true }),
      ]).start();
    }
    lastBonus.current = bonusPosts;
  }, [bonusPosts, bonusPulse]);

  // COMPLAINT MODE (components/ucs/ComplaintMode): the post is also recorded on the Universal
  // Complaint System, and its author picks how much of it friends see here.
  const [complaintOn, setComplaintOn] = useState(false);
  const [notSure, setNotSure] = useState(false);
  const [visibility, setVisibility] = useState<ComplaintVisibility>('profile');
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [postingComplaint, setPostingComplaint] = useState(false);
  // Who sees this post: only me, friends only, or (public profiles) public. One chooser for both
  // kinds of post; lib/postVisibility remembers where it was left. Never picked = friends only.
  const isPublicAuthor = profile?.publicProfile === true;
  const [postVis, setPostVis] = useState<PostVisibility>('friends');
  useEffect(() => {
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    let live = true;
    loadVisibilityPref(uid).then((v) => { if (live) setPostVis(v); });
    return () => { live = false; };
  }, []);
  // A complaint has its own "nobody sees it" choice, so Only me is not offered there.
  const visChoices = visibilityOptions(isPublicAuthor).filter((o) => !(complaintOn && o.key === 'me'));
  const shownVis: PostVisibility = (() => {
    const v = effectiveVisibility(postVis, isPublicAuthor);
    return complaintOn && v === 'me' ? 'friends' : v;
  })();
  const [celebrate, setCelebrate] = useState<{ detail: string; postId: string | null } | null>(null);
  // Their random complaint name, fetched the first time complaint mode is turned on.
  const [complaintName, setComplaintName] = useState<string | null>(null);
  useEffect(() => {
    if (!complaintOn || complaintName) return;
    let live = true;
    ucsName().then((n) => { if (live && n) setComplaintName(n); }).catch(() => {});
    return () => { live = false; };
  }, [complaintOn, complaintName]);
  const complaintNameRef = useRef<string | null>(null);
  complaintNameRef.current = complaintName;
  const [shuffling, setShuffling] = useState(false);
  const shuffleName = useMemo(
    () => makeNameShuffler(() => complaintNameRef.current, setComplaintName, (msg) => Alert.alert("Couldn't change your name", msg), setShuffling),
    []
  );
  // UCS reads one piece of text: the title leads (it usually names who it is about).
  const complaintText = useMemo(() => `${title.trim()}\n${content.trim()}`.trim().slice(0, 4000), [title, content]);
  const read = useMemo(() => readComplaint(complaintText, { notSure }), [complaintText, notSure]);
  const complaintReady =
    read.words >= MIN_WORDS && (read.quiet || (read.goals.who && read.goals.what && read.goals.better));
  const bonusTarget = useTourTarget('post-bonus');
  const complaintTarget = useTourTarget('post-complaint');
  // The ? shows the same small card the Feed shows once (posts, complaints); the bonus posts
  // pill is a button that explains the pace. Both sit over this screen and close on a tap outside.
  const [introOpen, setIntroOpen] = useState(false);
  const [paceOpen, setPaceOpen] = useState(false);
  const startPostTour = () => setIntroOpen(true);

  // The post tour is opt-in (the ? in the header). It used to auto-start on the first visit, which
  // put five steps of rules and a trip to Settings between a new user and their first post; the pace
  // note it opened with is already on screen above the Post button.

  const functions = getFunctions();
  const checkPostAllowed = httpsCallable<{ useBonus: boolean; tzOffsetMin?: number }, { allowed: boolean; reason?: string; availableDay?: string; usedBonus?: boolean; bonusLeft?: number }>(
    functions,
    'checkPostAllowed'
  );

  const wordCount = useMemo(
    () => (content.trim().length ? content.trim().split(/\s+/).length : 0),
    [content]
  );
  const isCharLimitExceeded = content.length > 10000;

  // word-count colour: grey → amber → red
  const counterColor =
    wordCount > 950 ? colors.error :
    wordCount > 800 ? '#F59E0B' :
    colors.subtle;

  // ── Auth guard ────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!auth.currentUser) router.replace('/');
  }, [router]);

  // ── Load draft from disk ────────────────────────────────────────────────
  useEffect(() => {
    (async () => {
      try {
        if ((await AsyncStorage.getItem(COMPLAINT_VIS_KEY)) === 'hidden') setVisibility('hidden');
        const raw = listId ? null : await AsyncStorage.getItem(DRAFT_KEY);
        if (listId) setTitle(listTitle.slice(0, 150));
        if (raw) {
          const d = JSON.parse(raw);
          if (d.title) setTitle(d.title);
          if (d.link) setLink(d.link);
          if (d.content) setContent(d.content);
        }
      } catch {}
      setDraftLoaded(true);
    })();
  }, []);

  // ── Auto-save draft on every change ─────────────────────────────────────
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!draftLoaded || listId) return;      // don't save before we've loaded; a list post is not the draft
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      AsyncStorage.setItem(DRAFT_KEY, JSON.stringify({ title, link, content })).catch(() => {});
    }, 400);                                  // debounce 400ms
  }, [title, link, content, draftLoaded]);

  // ── Live bonus-post count ─────────────────────────────────────────────────
  useEffect(() => {
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    const unsub = onSnapshot(doc(db, 'users', uid), (snap) => {
      if (snap.exists()) {
        const val = (snap.data() as any)?.bonusPosts;
        setBonusPosts(typeof val === 'number' ? val : 3);
      }
    });
    return unsub;
  }, []);

  // ── Initial rate-limit check ──────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const result = await checkPostAllowed({ useBonus: false, tzOffsetMin: new Date().getTimezoneOffset() });
        if (cancelled) return;
        const data = result.data;
        if (!data.allowed && data.reason === 'rate_limited') {
          setRateLimitInfo({ limited: true, availableDay: data.availableDay ?? 'Soon' });
        } else {
          setRateLimitInfo({ limited: false, availableDay: '' });
        }
      } catch {
        if (!cancelled) setRateLimitInfo({ limited: false, availableDay: '' });
      } finally {
        if (!cancelled) setCheckingLimit(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Minimal URL plausibility check: must look like "something.tld[…]" with no
  // whitespace, where the TLD-ish part is at least 2 chars. Doesn't require a
  // protocol, a user can type "example.com" or "https://example.com/path".
  const PLAUSIBLE_URL = /^[^\s]+\.[^\s]{2,}$/;

  // ── Field validation (shared) ─────────────────────────────────────────────
  const validateFields = (): boolean => {
    if (!title.trim() || (!content.trim() && !listId)) {
      Alert.alert('Missing fields', listId ? 'A title is required.' : 'Title and content are required.');
      return false;
    }
    if (listId && !profile?.username) {
      Alert.alert('One moment', 'Your profile is still loading. Try again in a second.');
      return false;
    }
    if (wordCount > 1000) {
      Alert.alert('Limit exceeded', 'Please limit your post to 1000 words.');
      return false;
    }
    if (isCharLimitExceeded) {
      Alert.alert('Character limit exceeded', 'Max ~10,000 characters.');
      return false;
    }
    const trimmedLink = listId ? '' : link.trim();
    if (trimmedLink && !PLAUSIBLE_URL.test(trimmedLink)) {
      Alert.alert('Invalid link', 'That doesn’t look like a URL. Try something like example.com or https://example.com.');
      return false;
    }
    return true;
  };

  // ── Write post to Firestore ───────────────────────────────────────────────
  const writePost = async (extra: Record<string, unknown> = {}, quiet = false, bonusLeft?: number): Promise<string | null> => {
    const user = auth.currentUser;
    if (!user) {
      Alert.alert('Not signed in', 'Please sign in to create a post.');
      router.replace('/');
      return null;
    }
    // Trim content so whitespace-only padding doesn't end up persisted.
    const trimmedContent = content.trim();
    const tags = (trimmedContent.match(/#\w+/g) || []).map((t) => t.slice(0, 50));
    const ref = await addDoc(collection(db, 'Posts'), {
      title: title.trim(),
      link: listId && profile?.username ? buildListUrl(profile.username, listId) : link.trim() || null,
      content: trimmedContent,
      author: user.uid,
      authorName: profile?.username || null,
      // Client clock can be skewed, which hides or misorders posts in the feed.
      // timestampServer is authoritative, numeric timestamp stays as a fallback for
      // old docs and for optimistic ordering before the server value resolves.
      timestamp: Date.now(),
      timestampServer: serverTimestamp(),
      tags,
      // A complaint's reach is picked in complaint mode (friends' feeds, my profile only, nobody).
      // It never goes public from here: the public switch is not shown for one.
      visibility: complaintOn ? 'friends' : shownVis,
      ...(listId && takeSuggestions ? { takeSuggestions: true } : {}),
      ...extra,
    });
    if (!listId) await AsyncStorage.removeItem(DRAFT_KEY);
    setTitle('');
    setLink('');
    setContent('');
    if (quiet) return ref.id;
    // A bonus post is spent silently (Brian, 2026-12-05): no word about it here.
    Alert.alert('Posted!', 'Your post is live.');
    // Land on the feed scrolled to the just-created post. The feed reads scrollToPostId
    // and forces "show mine" on, so the user's own post isn't hidden by the default filter.
    goTab({ pathname: '/feed', params: { scrollToPostId: ref.id } });
    return ref.id;
  };

  // ── Complaint mode ────────────────────────────────────────────────────────
  // Next: the complaint system's model reads it. Nothing is posted anywhere yet.
  const handleComplaintNext = async () => {
    press();
    if (analyzing || !auth.currentUser) return;
    if (!validateFields()) return;
    // Only a complaint going to friends' feeds spends a post: say so before the wait.
    if (visibility === 'feed' && (rateLimitInfo?.limited ?? false) && bonusPosts <= 0) {
      Alert.alert('No posts left right now', 'Pick "My profile only" to post it without using one, or wait for your next post.');
      return;
    }
    Keyboard.dismiss();
    setAnalyzing(true);
    try {
      setAnalysis(await ucsAnalyze(complaintText, notSure));
    } catch (e: any) {
      Alert.alert("Couldn't check it", e?.message ?? 'Try again in a moment.');
    } finally {
      setAnalyzing(false);
    }
  };

  // Post it: on the complaint system first (it can still refuse), then as a BeKin post unless the
  // author hid it from friends.
  // A complaint is two writes: the complaint system, then the BeKin post. Once the first has gone
  // through it is remembered here, so a retry after the SECOND one fails (no signal, a rules
  // hiccup) picks up at the BeKin post and never files the complaint twice.
  const filedRef = useRef<{ draftId: string; out: Submitted; spent?: boolean } | null>(null);
  const handleComplaintPost = async (o: { useRewrite: boolean; removePII: boolean; keepPoints: number[]; acceptTerms: boolean }) => {
    press();
    if (postingComplaint || !analysis) return;
    setPostingComplaint(true);
    try {
      const limited = rateLimitInfo?.limited ?? false;
      if (visibility === 'feed' && !limited) {
        // Not limited: this check spends nothing, it only catches the daily cap before we record.
        const ok = (await checkPostAllowed({ useBonus: false, tzOffsetMin: new Date().getTimezoneOffset() })).data;
        if (!ok.allowed) {
          Alert.alert('No posts left right now', 'Go back and pick "My profile only" to post it without using one.');
          return;
        }
      }
      const filed = filedRef.current?.draftId === analysis.draftId ? filedRef.current.out : null;
      const out = filed ?? (await ucsSubmit({ draftId: analysis.draftId, ...o, visibility }));
      filedRef.current = { draftId: analysis.draftId, out };
      AsyncStorage.setItem(COMPLAINT_VIS_KEY, visibility === 'hidden' ? 'hidden' : 'profile').catch(() => {});
      let postId: string | null = null;
      // Kept for the author under users/{uid}/complaints (owner-only): what they wrote, and which
      // BeKin post carries it, so their profile can list every complaint and hide one later.
      const mine = { title: title.trim(), content: content.trim(), link: link.trim() || null, spice: analysis.result.spice ?? 1 };
      if (visibility === 'hidden') {
        await AsyncStorage.removeItem(DRAFT_KEY);
        setTitle(''); setLink(''); setContent('');
      } else {
        try {
          // A retry must not pay twice: the bonus post was already spent on the first attempt.
          const paid = filedRef.current?.spent === true;
          const spend = visibility === 'feed' && limited && !paid ? (await checkPostAllowed({ useBonus: true, tzOffsetMin: new Date().getTimezoneOffset() })).data : { allowed: true };
          if (spend.allowed && filedRef.current) filedRef.current.spent = true;
          if (spend.allowed) {
            postId = await writePost(
              { complaint: true, spice: analysis.result.spice ?? 1, ...(visibility === 'profile' ? { feedHidden: true } : {}) },
              true
            );
          }
        } catch {
          // Filed, but the BeKin post did not go through. Keep it in their own list (as hidden,
          // which is what it is right now) and offer the second half again. The draft stays.
          if (out.submissionId && auth.currentUser) {
            await setDoc(
              doc(db, 'users', auth.currentUser.uid, 'complaints', out.submissionId),
              { ...mine, postId: null, visibility: 'hidden' },
              { merge: true }
            ).catch(() => {});
          }
          setPostingComplaint(false);
          Alert.alert(
            "It's filed, but not on BeKin yet",
            'Your complaint is on the record. Posting it to BeKin did not go through.',
            [
              {
                text: 'Leave it off BeKin',
                style: 'cancel',
                onPress: () => {
                  filedRef.current = null;
                  AsyncStorage.removeItem(DRAFT_KEY).catch(() => {});
                  setTitle(''); setLink(''); setContent('');
                  setAnalysis(null);
                  setComplaintOn(false);
                  setNotSure(false);
                },
              },
              { text: 'Try again', onPress: () => { void handleComplaintPost(o); } },
            ]
          );
          return;
        }
      }
      if (out.submissionId && auth.currentUser) {
        await setDoc(
          doc(db, 'users', auth.currentUser.uid, 'complaints', out.submissionId),
          { ...mine, postId, visibility: postId ? visibility : 'hidden' },
          { merge: true }
        ).catch(() => {});
      }
      filedRef.current = null;
      setAnalysis(null);
      setComplaintOn(false);
      setNotSure(false);
      setCelebrate({
        detail:
          (out.joined > 0 ? 'It joined an issue other people have too.' : 'You started a new issue.') +
          (visibility === 'hidden' ? ' Nobody on BeKin sees it.' : postId ? '' : ' It is on the record, but you were out of BeKin posts, so friends will not see it.'),
        postId,
      });
    } catch (e: any) {
      Alert.alert("Couldn't post it", (e?.message ?? 'Try again in a moment.') + ' Your draft is still here.');
    } finally {
      setPostingComplaint(false);
    }
  };

  // ── Normal submit ─────────────────────────────────────────────────────────
  // ONE Post button (Brian, 2026-12-05). A post on a day in between spends a bonus post without
  // asking: "second post isn't special just because it is using the first bonus point." The check
  // spends one only when this post needs it, so it is always asked to.
  const handleSubmit = async () => {
    press();
    if (submitting) return;
    if (!auth.currentUser) { router.replace('/'); return; }
    if (!validateFields()) return;

    setSubmitting(true);
    let spent = false;
    try {
      const data = (await checkPostAllowed({ useBonus: true, tzOffsetMin: new Date().getTimezoneOffset() })).data;
      if (!data.allowed) {
        if (data.reason === 'daily_cap') {
          Alert.alert('Daily limit reached', 'You can post up to 5 times per day.');
        } else {
          // Out of posts after all (the count on screen was stale): show the out-of-posts view.
          setBonusPosts(0);
          setRateLimitInfo({ limited: true, availableDay: data.availableDay ?? 'Soon' });
        }
        return;
      }
      spent = data.usedBonus === true;
      await writePost({}, false, spent ? data.bonusLeft : undefined);
    } catch (e: any) {
      // A bonus post already spent stays spent: say the draft was kept so they can retry.
      Alert.alert(spent ? 'Post not saved' : 'Error', (e?.message ?? 'Could not create post.') + (spent ? ' Your draft is still here, please try again.' : ''));
    } finally {
      setSubmitting(false);
    }
  };

  // ── Loading state, only wait for profile, not rate-limit check ──────────
  if (!profileLoaded) {
    return (
      <View style={[styles.centered, { backgroundColor: colors.bg }]}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  const isLimited = rateLimitInfo?.limited ?? false;
  const availableDay = rateLimitInfo?.availableDay ?? '';
  // OUT OF POSTS: no free post today and no bonus post banked. The only state where the limit
  // gets in the way, so it is the one place it is explained in full.
  const outOfPosts = isLimited && bonusPosts <= 0;
  // Clear the REAL BottomBar height (64 + its inset-aware padding) plus a visible gap, so the
  // Post button never sits flush against the tab bar.
  // A real gap under the last control: the page fits by SHRINKING the flexible content box,
  // never by starving the buttons of breathing room against the tab bar.
  const bottomPadding = BOTTOM_BAR_HEIGHT + Math.max(insets.bottom, 8) + 20;

  // Two kinds of post: something nice, or a complaint. A complaint gets the Universal Complaint
  // System's help (Rudy) and its own choices about who sees it. Placed in the form below.
  // Nothing to choose for a complaint nobody on BeKin sees.
  const publicChoice = visChoices.length > 1 && !(complaintOn && visibility === 'hidden') ? (
    // Named choices side by side, the chosen one filled in. (It was an on/off switch whose
    // label changed, which read as "Friends only: off".)
    <View style={[styles.publicRow, { borderColor: colors.border, backgroundColor: colors.inputBg }]} accessibilityRole="radiogroup" accessibilityLabel="Who sees this post">
      {visChoices.map((o) => {
        const on = shownVis === o.key;
        return (
          <Pressable
            key={o.key}
            onPress={() => {
              tap();
              setPostVis(o.key);
              // Kept the moment it is picked, like the draft's words: leaving and coming back,
              // or the next post, starts on the same choice.
              const uid = auth.currentUser?.uid;
              if (uid) saveVisibilityPref(uid, o.key);
            }}
            style={[styles.publicChoice, on && { backgroundColor: colors.primary }]}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
          >
            <Ionicons name={o.icon} size={16} color={on ? '#fff' : colors.subtle} />
            <Text style={[styles.publicLabel, { color: on ? '#fff' : colors.subtle }]} numberOfLines={1}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  ) : null;

  const complaintSwitch = listId ? null : <ComplaintSwitchRow on={complaintOn} onChange={setComplaintOn} innerRef={complaintTarget} />;

  return (
    <>
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={['top', 'left', 'right']}>
        <KeyboardAvoidingView
          // iOS keyboard handling moved to the ScrollView's automaticallyAdjustKeyboardInsets:
          // unlike KAV padding, it also keeps the CARET visible as a multiline field grows past
          // the keyboard line (typing low in a long post used to disappear under the keyboard).
          // Both at once would double-compensate, so the KAV is inert on iOS now. Android is
          // edge-to-edge (the window no longer resizes for the keyboard), so it pads there.
          style={{ flex: 1 }}
          behavior={Platform.OS === 'android' ? 'padding' : undefined}
        >
          <ScrollView
            keyboardShouldPersistTaps="handled"
            automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
            contentContainerStyle={[styles.container, { paddingBottom: bottomPadding, flexGrow: 1 }]}
          >
            {/* Header */}
            <View style={styles.headerRow}>
              {/* Back to wherever New Post was opened from (the feed, scrolled where it was; or the
                  profile, for a list). A normal post's draft is kept. */}
              <Pressable
                onPress={() => { tap(); if (router.canGoBack()) router.back(); else goTab('/feed'); }}
                hitSlop={8}
                style={styles.headerBack}
                accessibilityRole="button"
                accessibilityLabel="Back"
              >
                <Ionicons name="chevron-back" size={28} color={colors.primary} />
              </Pressable>
              <Text style={[styles.h1, { color: colors.text }]}>New Post</Text>
              <TutorialButton onPress={startPostTour} style={styles.headerHelp} />
            </View>

            <View style={[styles.form, { flex: 1 }]}>
              <FloatField
                label="Title"
                value={title}
                onChangeText={setTitle}
                returnKeyType="next"
                maxLength={150}
                themeColors={{ primary: colors.primary, subtle: colors.subtle, text: colors.text, border: colors.border, inputBg: colors.inputBg }}
              />

{listId ? (
                // The link line of a list post: the list it opens. Not editable, it is the point. A tap
                // shows the real list, so they know the right one is going out.
                <Pressable
                  onPress={() => { tap(); setListPreviewOpen(true); }}
                  disabled={!listData}
                  style={({ pressed }) => [styles.listLink, { borderColor: colors.border, backgroundColor: colors.inputBg }, pressed && { opacity: 0.8 }]}
                  accessibilityRole="button"
                  accessibilityLabel={`Preview your list: ${listTitle}`}
                >
                  <Ionicons name="list" size={18} color={colors.primary} />
                  <Text style={[styles.listLinkTxt, { color: colors.text }]} numberOfLines={1}>
                    Opens your list: {listTitle}
                  </Text>
                  <Ionicons name="chevron-forward" size={16} color={colors.subtle} />
                </Pressable>
              ) : (
                            <FloatField
                label="Link  (optional)"
                value={link}
                onChangeText={setLink}
                autoCapitalize="none"
                keyboardType="url"
                returnKeyType="next"
                maxLength={500}
                themeColors={{ primary: colors.primary, subtle: colors.subtle, text: colors.text, border: colors.border, inputBg: colors.inputBg }}
              />
              )}

              <FloatField
                label={listId ? "Content  (optional)" : "Content"}
                value={content}
                onChangeText={setContent}
                multiline
                textAlignVertical="top"
                autoCorrect
                autoCapitalize="sentences"
                // Enter must insert a NEWLINE: with returnKeyType="done", Android replaces the
                // Enter key with a Done action key, making paragraphs impossible to type. The
                // floating dismiss icon is the dismiss affordance instead.
                submitBehavior="newline"
                // flex absorbs the leftover height; the MIN is deliberately small so that on
                // shorter screens (or when rate-limited, with the extra bonus UI below) the whole
                // page still fits WITHOUT scrolling: nobody should scroll here except inside
                // their own content.
                fieldStyle={{ flex: 1, minHeight: 132 }}
                themeColors={{ primary: colors.primary, subtle: colors.subtle, text: colors.text, border: colors.border, inputBg: colors.inputBg }}
              />

              {/* Metadata row: quiet counters above the CTA (word count left, bonus inventory
                  right), so the primary button below stays full-width and centered. */}
              <View style={styles.counterRow}>
                <View>
                  <Text style={[styles.counterText, { color: counterColor }]}>
                    {wordCount} / 1000 words
                  </Text>
                  {isCharLimitExceeded && (
                    <Text style={[styles.counterExceeded, { color: colors.error }]}>Character limit exceeded</Text>
                  )}
                </View>
                {/* A button: the pace used to be a line of small print at the top of the screen. */}
                <Pressable
                  ref={bonusTarget}
                  collapsable={false}
                  onPress={() => setPaceOpen(true)}
                  hitSlop={8}
                  style={({ pressed }) => [styles.bonusPill, { borderColor: colors.primary, backgroundColor: colors.inputBg }, pressed && { opacity: 0.7 }]}
                  accessibilityRole="button"
                  accessibilityLabel={`${bonusPosts} ${bonusPosts === 1 ? 'bonus post' : 'bonus posts'}. How posting works`}
                >
                  <Animated.Text style={[styles.bonusCount, { color: colors.primary, transform: [{ scale: bonusPulse }] }]}>{bonusPosts}</Animated.Text>
                  <Text style={[styles.bonusLabel, { color: colors.text }]}>
                    {bonusPosts === 1 ? 'bonus post' : 'bonus posts'}
                  </Text>
                  <Ionicons name="information-circle-outline" size={15} color={colors.primary} />
                </Pressable>
              </View>

              {complaintOn ? (
                <>
                  {complaintSwitch}
                  <ComplaintPanel
                    read={read}
                    notSure={notSure}
                    onNotSure={() => setNotSure((n) => !n)}
                    visibility={visibility}
                    onVisibility={setVisibility}
                    reading={analyzing}
                    name={complaintName}
                    onShuffle={shuffleName}
                    shuffling={shuffling}
                  />
                  <Pressable
                    onPress={handleComplaintNext}
                    disabled={!complaintReady || analyzing}
                    style={({ pressed }) => [
                      styles.submitBtn,
                      { backgroundColor: '#E0452B', shadowColor: '#E0452B' },
                      (!complaintReady || analyzing) && [styles.submitBtnDisabled, { backgroundColor: colors.border }],
                      pressed && { opacity: 0.88 },
                    ]}
                  >
                    {analyzing ? <ActivityIndicator color="#fff" /> : <Text style={styles.submitTxt}>Next</Text>}
                  </Pressable>
                </>
              ) : null}

              {complaintOn ? null : outOfPosts ? (
                // Instead of the privacy choice and the Post button: when the next post is, big,
                // and how the limit works.
                <View style={[styles.outBox, { borderColor: colors.border, backgroundColor: colors.inputBg }]}>
                  <Text style={[styles.outKicker, { color: colors.subtle }]}>You're out of posts</Text>
                  <Text style={[styles.outWhen, { color: colors.text }]}>
                    You get another post {availableDay === 'Tomorrow' ? 'tomorrow' : availableDay}
                  </Text>
                  <Text style={[styles.outBody, { color: colors.text }]}>You get 1 post every other day.</Text>
                  <Text style={[styles.outBody, { color: colors.text }]}>
                    A post on a day in between uses a bonus post. You have 0.
                  </Text>
                  <Text style={[styles.outBody, { color: colors.text }]}>
                    Every 2 days you go without posting banks a bonus post, up to 3.
                  </Text>
                  {listId ? null : <Text style={[styles.outBody, { color: colors.subtle, marginBottom: 0 }]}>Your draft is saved until you next post.</Text>}
                </View>
              ) : (
                <>
                  {listId ? (
                    <View style={[styles.suggestRow, { borderColor: takeSuggestions ? colors.primary : colors.border, backgroundColor: colors.inputBg }]}>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.suggestTitle, { color: colors.text }]}>Take suggestions</Text>
                        <Text style={[styles.suggestSub, { color: colors.subtle }]}>
                          People who see the post can suggest additions and vote on them. You add the ones you like.
                        </Text>
                      </View>
                      <Switch
                        value={takeSuggestions}
                        onValueChange={(v) => { tap(); setTakeSuggestions(v); }}
                        trackColor={{ false: colors.border, true: colors.primary }}
                        thumbColor="#fff"
                        accessibilityLabel="Take suggestions"
                      />
                    </View>
                  ) : null}
                  {publicChoice}
                  {/* Primary action: full-width, centered, nothing riding beside it. */}
                  <Pressable
                    onPress={handleSubmit}
                    disabled={submitting || checkingLimit}
                    style={({ pressed }) => [
                      styles.submitBtn,
                      { backgroundColor: colors.primary, shadowColor: colors.primary },
                      (submitting || checkingLimit) && [styles.submitBtnDisabled, { backgroundColor: colors.border }],
                      pressed && !checkingLimit && { opacity: 0.88 },
                    ]}
                  >
                    {submitting || checkingLimit
                      ? <ActivityIndicator color="#fff" />
                      : <Text style={styles.submitTxt}>Post</Text>
                    }
                  </Pressable>
                </>
              )}

              {/* Complaint switch. OFF: sits LAST, under Post, so someone posting normally sees
                  everything they need before it (Brian, 2026-11-26). ON: it heads the complaint
                  section above instead, so the switch just flipped stays on screen. */}
              {complaintOn ? null : complaintSwitch}
            </View>
          </ScrollView>

        </KeyboardAvoidingView>
        <ListViewModal list={listPreviewOpen ? listData : null} onClose={() => setListPreviewOpen(false)} />
        <IntroCard visible={introOpen} pages={FEED_PAGES} onClose={() => setIntroOpen(false)} />
        <IntroCard visible={paceOpen} pages={PACE_PAGES} onClose={() => setPaceOpen(false)} />

        <BottomBar />

        {analysis ? (
          <ComplaintReview
            analysis={analysis}
            text={complaintText}
            posting={postingComplaint}
            onBack={() => setAnalysis(null)}
            onPostNormally={() => { setAnalysis(null); setComplaintOn(false); }}
            onPost={handleComplaintPost}
          />
        ) : null}
        <Celebration
          visible={!!celebrate}
          detail={celebrate?.detail ?? ''}
          onDone={() => {
            const id = celebrate?.postId ?? null;
            setCelebrate(null);
            if (id) goTab({ pathname: '/feed', params: { scrollToPostId: id } });
            else goTab('/feed');
          }}
        />

        {kbVisible && (
          <Pressable
            onPress={() => { tap(); Keyboard.dismiss(); }}
            hitSlop={12}
            // Android's reported keyboard height leaves out the nav bar strip it also covers.
            style={[styles.kbDismissBtn, { bottom: kbHeight + (Platform.OS === 'android' ? insets.bottom : 0) + 12 }]}
            accessibilityRole="button"
            accessibilityLabel="Dismiss keyboard"
          >
            <MaterialCommunityIcons name="keyboard-close-outline" size={26} color={colors.subtle} />
          </Pressable>
        )}
      </SafeAreaView>

    </>
  );
}

const styles = StyleSheet.create({
  container:   { padding: SCREEN_PAD },
  centered:    { flex: 1, alignItems: 'center', justifyContent: 'center' },

  h1:          { fontSize: 24, fontWeight: '700', marginBottom: 2, textAlign: 'center' },
  headerRow:   { position: 'relative', alignItems: 'center', justifyContent: 'center' },
  headerHelp:  { position: 'absolute', right: 0, top: 2 },
  headerBack:  { position: 'absolute', left: -6, top: -4, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  rateNote:    { fontSize: 13, marginBottom: 12, textAlign: 'center' },

  form:        { gap: 12 },

  // ── floating label field ──
  // ── counter ──
  counterRow:      { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  counterText:     { fontSize: 12, fontWeight: '500' },
  counterExceeded: { fontSize: 12, fontWeight: '600' },

  // ── who sees this post ──
  publicRow: { flexDirection: 'row', gap: 4, borderWidth: 1, borderRadius: 14, padding: 4 },
  publicChoice: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, borderRadius: 10, paddingVertical: 9 },
  publicLabel: { fontSize: 14, fontWeight: '600' },

  // ── submit ──
  submitBtn: {
    borderRadius: 14,
    paddingVertical: 15,
    alignItems: 'center',
    marginTop: 4,
    shadowOpacity: 0.35,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  submitBtnDisabled: {
    shadowOpacity: 0,
    elevation: 0,
  },
  submitTxt: {
    color: '#fff',
    fontSize: 17,
    fontWeight: '700',
    letterSpacing: 0.3,
  },

  suggestRow: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 12 },
  suggestTitle: { fontSize: 16, fontWeight: '700' },
  suggestSub: { fontSize: 13, lineHeight: 18, marginTop: 2 },
  listLink: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, height: 52 },
  listLinkTxt: { flex: 1, fontSize: 15 },
  // ── bonus pill (always visible, in the metadata row; also the post-tour's spotlight target) ──
  bonusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  bonusCount: {
    fontSize: 15,
    fontWeight: '800',
  },
  bonusLabel: {
    fontSize: 12,
    fontWeight: '500',
  },

  // ── available day message ──
  // ── out of posts ──
  outBox: { borderWidth: 1, borderRadius: 14, padding: 18 },
  outKicker: { fontSize: 13, fontWeight: '700', letterSpacing: 0.4, textTransform: 'uppercase', marginBottom: 8 },
  outWhen: { fontSize: 24, lineHeight: 30, fontWeight: '800', marginBottom: 14 },
  outBody: { fontSize: 15, lineHeight: 22, marginBottom: 8 },

  kbDismissBtn: { position: 'absolute', right: 16, zIndex: 10 },
});
