// app/_layout.tsx
import { goTab } from "../lib/nav";
import React, { useEffect, useRef, useState } from "react";
import { Stack, usePathname, useRouter, useRootNavigationState } from "expo-router";
import { ActivityIndicator, Alert, AppState, Platform, View } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SplashScreen from "expo-splash-screen";
import * as Notifications from "expo-notifications";
import * as Linking from "expo-linking";
import { StatusBar } from "expo-status-bar";
import { AuthProvider, useAuth } from "../providers/AuthProvider";
import { ThemeProvider, useTheme } from "../providers/ThemeProvider";
import { NetworkProvider, useOnline } from "../providers/NetworkProvider";
import { TourProvider, useTour } from "../providers/TourProvider";
import { markOpenedByNotification, markTourInterrupted } from "../lib/launchFlags";
import { initNotifications } from "../lib/push";
import { OnboardingProvider } from "../providers/OnboardingProvider";
import { SetupTourDriver } from "../components/tutorial/setupTour";
import WebFrame from "../components/WebFrame";
import OfflineBanner from "../components/OfflineBanner";
import VerifyEmailGate from "../components/VerifyEmailGate";
import UpdateRequiredGate from "../components/UpdateRequiredGate";
import FriendCelebration, { type FriendCelebrationVariant } from "../components/FriendCelebration";
import UpdateModal from "../components/UpdateModal";
import ErrorBoundary, { logClientError } from "../components/ErrorBoundary";
import { getSeen } from "../lib/tutorialFlags";
import { getTourOffer, setTourOffer, INVITE_CLAIM_DONE_KEY } from "../lib/tourOffer";
import {
  parseInviteCode,
  parseGuestId,
  stashPendingInvite,
  getPendingInvite,
  clearPendingInvite,
  redeemInviteCode,
  prefetchMyInviteCode,
  captureInstallReferrerInvite,
  claimDeferredInvites,
  parseBeaconToken,
  stashPendingInviteExtras,
  getPendingInviteExtras,
} from "../lib/inviteLink";
import { doc, setDoc, serverTimestamp, arrayUnion, collection, deleteDoc, onSnapshot, type QueryDocumentSnapshot } from "firebase/firestore";
import { auth, db } from "../firebase.config";
import { ensureAutoUsername } from "../lib/autoUsername";
import { setAnalyticsUser, track, trackScreen } from "../lib/analytics";

SplashScreen.preventAutoHideAsync().catch(() => {});

// Global uncaught-JS-error net. Installs once: logs to console + best-effort Firestore,
// then chains to the previous handler so default red-box / crash behavior is preserved.
declare const global: any;
(function installGlobalErrorHandler() {
  const g = global as any;
  if (g.__BEKIN_GLOBAL_ERR_INSTALLED__) return;
  const errorUtils = g.ErrorUtils;
  if (!errorUtils?.setGlobalHandler || !errorUtils?.getGlobalHandler) return;
  g.__BEKIN_GLOBAL_ERR_INSTALLED__ = true;
  const previous = errorUtils.getGlobalHandler();
  errorUtils.setGlobalHandler((error: any, isFatal?: boolean) => {
    console.error("Uncaught JS error:", error, "isFatal:", isFatal);
    void logClientError(error, isFatal ? "global-fatal" : "global");
    if (typeof previous === "function") previous(error, isFatal);
  });
})();

/** Routes that are accessible when NOT signed in */
const PUBLIC_ROUTES = new Set<string>([
  "/",            // login
  "/signup",      // create account
  "/forgot-password",
  "/privacy",
  "/legal",
]);

// The post/profile link someone opened before signing in (see the gate below). In memory only:
// it is for the sign-in that follows straight away.
let linkAfterSignIn: string | null = null;

function Gate() {
  const { user, initialized, profile, profileLoaded } = useAuth();
  const { colors, isDark } = useTheme();
  const router = useRouter();
  const pathname = usePathname();
  const navState = useRootNavigationState(); // ✅ tells us when navigation is mounted
  const tour = useTour();
  const online = useOnline();

  useEffect(() => {
    // wait until auth is known AND the navigator is mounted
    if (!initialized || !navState?.key) return;

    if (user) {
      if (pathname === "/" || pathname === "/signup") {
        // A post or profile link tapped while signed out: go there now instead of dropping it.
        const link = linkAfterSignIn;
        linkAfterSignIn = null;
        // Already inside the app with this screen stacked on top (a friend link tapped while
        // signed in passes through "/"): go back down to the tabs. replace would build a second
        // copy of all five tabs above the first (lib/nav).
        if (router.canDismiss()) goTab("/home");
        else router.replace("/home");
        if (link) setTimeout(() => router.push(link as any), 350);
      }
    } else {
      // /legal/privacy, /legal/terms, /legal/guidelines are the real routes, so any
      // /legal/* path is public even though the set only lists the "/legal" base.
      if (!PUBLIC_ROUTES.has(pathname) && !pathname.startsWith("/legal")) {
        if (/^\/bekin\/(p|u)\/[^/]+$/.test(pathname)) linkAfterSignIn = pathname;
        router.replace("/");
      }
    }

    // hide splash only once we can safely render/navigate
    SplashScreen.hideAsync().catch(() => {});
  }, [initialized, navState?.key, user, pathname, router]);

  // --- Funnel plumbing ---
  // Analytics identity + a screen view per route (expo-router has no automatic screen tracking).
  useEffect(() => {
    setAnalyticsUser(user?.uid ?? null);
  }, [user?.uid]);
  useEffect(() => {
    if (initialized && navState?.key) trackScreen(pathname === "/" ? "/welcome" : pathname);
  }, [initialized, navState?.key, pathname]);

  // Every account has a username from the start: one is assigned (from their name or email) the
  // first time we see a signed-in profile without one. Editable later on Friends.
  useEffect(() => {
    if (user?.uid && profileLoaded && !profile?.username?.trim()) void ensureAutoUsername(user.uid);
    // online: a first launch with no connection tries again when it returns, not next launch.
  }, [user?.uid, profileLoaded, profile?.username, online]);

  // The foreground notification handler and Android's channel. The sign-in screen sets these up
  // too, but a launch straight into a post or profile link never shows that screen.
  useEffect(() => {
    void initNotifications();
  }, []);

  // One "was here today" stamp per day on the owner-only users doc: enough to read retention
  // (came back on day 1 / day 7) per signup cohort without any analytics console. Capped by the
  // server-side report at what it needs; a day string is ~10 bytes.
  useEffect(() => {
    const uid = user?.uid;
    if (!uid) return;
    const stamp = async () => {
      try {
        const today = new Date().toISOString().slice(0, 10);
        const key = `@bekin_active_day:${uid}`;
        if ((await AsyncStorage.getItem(key)) === today) return;
        await setDoc(
          doc(db, "users", uid),
          { lastActiveAt: serverTimestamp(), activeDays: arrayUnion(today) },
          { merge: true }
        );
        await AsyncStorage.setItem(key, today);
      } catch {
        // best effort; tomorrow's launch tries again
      }
    };
    stamp();
    const sub = AppState.addEventListener("change", (st) => {
      if (st === "active") stamp();
    });
    return () => sub.remove();
  }, [user?.uid]);

  // --- Notification deep linking ---
  // Taps are STAGED into state and routed only once auth + the navigator have settled on a real
  // app route. Routing straight from the tap raced the auth redirect on cold start ("/" -> "/home"):
  // two near-simultaneous router.replace calls, and the notification's one (carrying the beaconId)
  // could be dropped, so the app opened but the beacon chat never did.
  const handledColdStart = useRef(false);
  const [pendingNotif, setPendingNotif] = useState<Record<string, any> | null>(null);

  useEffect(() => {
    if (Platform.OS === "web") return; // no push notifications on the web build
    const stage = (data: Record<string, any> | undefined) => {
      if (data?.type) {
        markOpenedByNotification();
        setPendingNotif(data);
      }
    };
    // Each tap is acted on once. The "last response" can be handed back again on a later launch
    // (and the launch tap can arrive through both paths below), which would reopen a beacon from
    // days ago as "Beacon ended" for someone who just opened the app from its icon.
    const HANDLED_KEY = "@bekin_last_notif_handled";
    const remember = (id?: string) => {
      if (id) AsyncStorage.setItem(HANDLED_KEY, id).catch(() => {});
    };
    // Tap while the app is running (foreground / background)
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      remember(response.notification.request.identifier);
      stage(response.notification.request.content.data);
    });
    // Cold start (app was killed, the tap launched it)
    if (!handledColdStart.current) {
      handledColdStart.current = true;
      Notifications.getLastNotificationResponseAsync().then(async (response) => {
        if (!response) return;
        const id = response.notification.request.identifier;
        const seen = id ? await AsyncStorage.getItem(HANDLED_KEY).catch(() => null) : null;
        if (id && seen === id) return;
        remember(id);
        stage(response.notification.request.content.data);
      }).catch(() => {});
    }
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (!pendingNotif || !initialized || !navState?.key || !user) return;
    // Still on the auth screens: the signed-in redirect to /home hasn't landed yet. Keep the tap
    // staged; this effect re-runs when pathname changes.
    if (pathname === "/" || pathname === "/signup") return;
    const data = pendingNotif;
    setPendingNotif(null);
    // The notification goes first: a tour on screen gets out of the way, and comes back next launch.
    if (tour.isActive) {
      markTourInterrupted();
      tour.endTour(false);
    }
    const t = String(data.type);
    const enc = (v: any) => encodeURIComponent(String(v));
    if ((t === "beacon" || t === "beacon_comment") && data.beaconId) {
      track("beacon_opened_from_push", { kind: t });
      const beaconId = enc(data.beaconId);
      if (t === "beacon_comment" && data.messageId) {
        const messageId = enc(data.messageId);
        goTab(`/home?beaconId=${beaconId}&messageId=${messageId}` as any);
      } else {
        goTab(`/home?beaconId=${beaconId}` as any);
      }
    } else if (t === "post_comment" && data.postId) {
      const postId = enc(data.postId);
      if (data.commentId) {
        const commentId = enc(data.commentId);
        goTab(`/feed?postId=${postId}&commentId=${commentId}` as any);
      } else {
        goTab(`/feed?postId=${postId}` as any);
      }
    } else if (t === "new_post" && data.postId) {
      const postId = enc(data.postId);
      goTab(`/feed?scrollToPostId=${postId}` as any);
    } else if (t === "friend_request") {
      goTab("/friends");
    } else if (t === "friend_joined") {
      // A friend came in through my link (or accepted my request): land where the beacon is.
      goTab("/home");
    } else if (t === "follow") {
      // A new follower: the notifications list, where the entry has Follow back.
      // navigate, not push: tapping one while Activity is open must not stack a second copy.
      router.navigate("/activity");
    }
  }, [pendingNotif, initialized, navState?.key, user, pathname, router]);

  // --- Referral invite deep link ---
  // Capture an incoming invite code from a deep link / Universal Link (works pre-auth) and
  // stash it so it survives signup.
  // Declared ahead of the capture effect below, which un-latches it when a fresh code lands.
  const redeemDoneRef = useRef(false);
  const redeemInFlightRef = useRef(false);
  // Link-made friendship celebration (variant 'first' = new user pre-tutorial, 'link' = existing
  // user adding via link; names can be several when a claim-all matched multiple sharers).
  const [celebrate, setCelebrate] = useState<{ names: string[]; variant: FriendCelebrationVariant } | null>(null);
  const celebrateRef = useRef(celebrate);
  celebrateRef.current = celebrate;

  // "Your friend is here" notices (functions/src/friendNotice.ts): someone came in through MY
  // link, or accepted MY request. The server writes one doc per friend and pushes; here the same
  // news gets its celebration whenever the app is next open (with or without the push), and the
  // doc is deleted once shown. Link arrivals go first; acceptances follow when that one closes.
  const noticeDocsRef = useRef<QueryDocumentSnapshot[]>([]);
  const showFriendNotices = React.useCallback(() => {
    if (celebrateRef.current) return;
    const now = Date.now();
    // The name is stamped a moment after the doc lands; give it a few seconds before going without.
    const ready = noticeDocsRef.current.filter((d) => {
      const x = d.data() as any;
      return !!x?.name || now - (x?.createdAt?.toMillis?.() ?? 0) > 15_000;
    });
    if (!ready.length) return;
    // One kind at a time: new people who came in through my link, existing users who used it, then
    // people from the same group invite, then accepted requests. The rest show on the next pass.
    const kindOf = (d: QueryDocumentSnapshot) => {
      const k = (d.data() as any)?.kind;
      return k === "accepted" || k === "group" || k === "linked" ? k : "joined";
    };
    const variant: FriendCelebrationVariant = (["joined", "linked", "group", "accepted"] as const).find((k) => ready.some((d) => kindOf(d) === k))!;
    const group = ready.filter((d) => kindOf(d) === variant);
    track("friend_notice_shown", { kind: variant, count: group.length });
    setCelebrate({ names: group.map((d) => String((d.data() as any)?.name || "")), variant });
    const shown = new Set(group.map((d) => d.id));
    noticeDocsRef.current = noticeDocsRef.current.filter((d) => !shown.has(d.id));
    group.forEach((d) => deleteDoc(d.ref).catch(() => {}));
  }, []);
  useEffect(() => {
    const uid = user?.uid;
    noticeDocsRef.current = [];
    if (!uid) return;
    return onSnapshot(
      collection(db, "users", uid, "friendNotices"),
      (snap) => {
        noticeDocsRef.current = snap.docs;
        showFriendNotices();
      },
      () => {}
    );
  }, [user?.uid, showFriendNotices]);

  // Warm my own invite code the moment we know who's signed in, so the Friends screen's
  // "Share friend link" button is live immediately instead of waiting on a cold callable.
  useEffect(() => {
    if (user?.uid) prefetchMyInviteCode(user.uid);
  }, [user?.uid]);

  const incomingUrl = Linking.useURL();
  // Bumped once a fresh incoming code is STORED. A link can arrive while the app is already
  // running, after the redeem pass below latched "done for this session" (nothing was pending at
  // startup); this tick un-latches it and re-runs the pass, and only after the stash write has
  // landed so the pass can't read stale storage.
  const [inviteTick, setInviteTick] = useState(0);
  useEffect(() => {
    const code = parseInviteCode(incomingUrl);
    if (!code) return;
    // A link shared from a lit beacon also carries that beacon's token (?b=); keep it with the code
    // so the redeem can let this person into the beacon and the app can open it.
    const via = Platform.OS === "web" ? "web" : "link";
    Promise.resolve(stashPendingInvite(code))
      .then(() => stashPendingInviteExtras(parseBeaconToken(incomingUrl), via, parseGuestId(incomingUrl)))
      .then(() => {
        redeemDoneRef.current = false;
        setInviteTick((t) => t + 1);
      });
  }, [incomingUrl]);

  // A redeemed link that came from a shared beacon lands on that beacon. Held until any
  // celebration is dismissed (it is a Modal and would sit on top of the chat), and delayed a beat
  // so the server has stamped the new friend into the beacon's audience before they try to RSVP.
  const [pendingBeaconId, setPendingBeaconId] = useState<string | null>(null);

  // Android deferred attribution: on first launch, read the Play Install Referrer (the store
  // carries the invite code through install). A found code is stashed like a tapped link, then the
  // redeem pass below connects the pair the moment the user is signed in/up.
  useEffect(() => {
    captureInstallReferrerInvite().then((found) => {
      if (found) {
        redeemDoneRef.current = false;
        setInviteTick((t) => t + 1);
      }
    });
     
  }, []);

  // iOS deferred attribution: Apple passes nothing through an App Store install, so once per
  // install (after sign-in, and only when no tapped link is already pending) ask the server
  // whether this IP recently visited an invite link. A match auto-friends with NO confirm
  // (product call: minimum new-user friction). Visits serve EVERY install on the network while
  // they live (a group sharing one link all auto-connect); the guards against a wrong match are
  // server-side (24h visit expiry, self-invite filtering), and the celebration screen names who
  // you connected with, so a rare shared-WiFi mismatch is visible and unfriendable.
  useEffect(() => {
    if (Platform.OS !== "ios") return;
    if (!initialized || !navState?.key || !user) return;
    const CLAIM_KEY = INVITE_CLAIM_DONE_KEY;
    (async () => {
      try {
        if (await AsyncStorage.getItem(CLAIM_KEY)) return;
        // One-shot per install, but only once the question was actually ANSWERED. Marking it done
        // up front meant one failed call (offline, a cold start, App Check not ready on a fresh
        // install) lost the friend's invite for good; now a failure leaves it for the next launch.
        if (await getPendingInvite()) { // a tapped link already carries the invite
          await AsyncStorage.setItem(CLAIM_KEY, "1");
          return;
        }
        const invites = await claimDeferredInvites();
        // Marked answered only after the redeems below, when there are any: Home waits on this
        // key to learn whether a beacon is about to open (lib/tourOffer inviteArrivalSettled).
        if (!invites.length) {
          await AsyncStorage.setItem(CLAIM_KEY, "1");
          return;
        }
        // Redeem every matched sharer directly (idempotent server-side); celebrate the ones that
        // actually created a new friendship.
        const names: string[] = [];
        let created = 0;
        let toBeacon = false;
        let failed: (typeof invites)[number] | undefined;
        for (const inv of invites) {
          try {
            const res = await redeemInviteCode(inv.code, { beaconToken: inv.beaconToken, via: "install", guestId: inv.guestId });
            if (!res.ok && res.error !== "SELF" && res.error !== "NOT_FOUND" && res.error !== "BAD_CODE" && res.error !== "BLOCKED") failed ??= inv;
            if (res.ok && res.beaconId) {
              toBeacon = true;
              await arriveAtBeacon(res.beaconId);
            }
            if (res.ok && !res.already) {
              track("invite_redeemed", { via: "install", beacon: !!res.beaconId });
              created += 1;
              const n = res.inviterUsername || inv.inviterUsername;
              if (n) names.push(n);
            }
          } catch {
            // one bad code must not sink the rest
            failed ??= inv;
          }
        }
        // A redeem that failed (a cold function, a network blip on the very first launch) used to
        // be dropped here for good: the claim is one-shot, so the friend who shared the link was
        // lost. Keep it as a pending invite; the redeem pass below retries it.
        if (failed) {
          await stashPendingInvite(failed.code);
          await stashPendingInviteExtras(failed.beaconToken ?? null, "install", failed.guestId ?? null);
          redeemDoneRef.current = false;
          setInviteTick((t) => t + 1);
        }
        await AsyncStorage.setItem(CLAIM_KEY, "1");
        // Headed into a beacon's chat: nothing goes in front of it (see arriveAtBeacon).
        if (created > 0 && !toBeacon) {
          const tourDone = await getSeen("beacon").catch(() => false);
          setCelebrate({ names, variant: tourDone ? "link" : "first" });
        }
      } catch {
        // best-effort; the re-tap fallback still works
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialized, navState?.key, user?.uid]);

  // A failed redeem tries again by itself a few times this session. Before, it waited for the next
  // launch (or the network dropping and returning), so one cold-start failure left a new person on
  // an empty Home for their whole first visit.
  const redeemRetriesRef = useRef(0);
  const retryRedeemSoon = () => {
    if (redeemRetriesRef.current >= 3) return;
    redeemRetriesRef.current += 1;
    setTimeout(() => setInviteTick((t) => t + 1), 4000 * redeemRetriesRef.current);
  };

  // Once authenticated, redeem any pending invite into an accepted friendship (server-side).
  // The DONE guard latches only on a definitive outcome (success or unrecoverable), so a transient
  // failure stays retryable; a separate IN-FLIGHT guard prevents overlapping runs. Re-runs on
  // auth change and on network recovery (online), so a failed redeem retries without an app restart.
  useEffect(() => {
    if (!initialized || !navState?.key || !user) return;
    if (redeemDoneRef.current || redeemInFlightRef.current) return;
    redeemInFlightRef.current = true;
    (async () => {
      try {
        const code = await getPendingInvite();
        if (!code) {
          redeemDoneRef.current = true; // nothing pending, done for this session
          return;
        }
        const extras = await getPendingInviteExtras();
        const res = await redeemInviteCode(code, extras);
        if (res.ok) {
          // Before the pending code is cleared: Home waits on that to learn whether a beacon is coming.
          if (res.beaconId) await arriveAtBeacon(res.beaconId);
          await clearPendingInvite();
          redeemDoneRef.current = true;
          if (!res.already) track("invite_redeemed", { via: extras.via, beacon: !!res.beaconId });
          if (!res.already && !res.beaconId) {
            // New users (tutorial not completed yet) get the first-friend celebration, then land
            // on the tutorial when they dismiss it. Existing users get the quicker 'link' variant.
            const tourDone = await getSeen("beacon").catch(() => false);
            setCelebrate({ names: res.inviterUsername ? [res.inviterUsername] : [], variant: tourDone ? "link" : "first" });
          }
        } else if (res.error === "SELF") {
          await clearPendingInvite(); // unrecoverable, stop retrying
          redeemDoneRef.current = true;
          Alert.alert(
            "That's your own friend link",
            "Share it with a friend instead; when they tap it, the two of you get connected."
          );
        } else if (res.error === "NOT_FOUND" || res.error === "BAD_CODE" || res.error === "BLOCKED") {
          await clearPendingInvite(); // unrecoverable, stop retrying
          redeemDoneRef.current = true;
        } else {
          retryRedeemSoon(); // transient: DONE stays unlatched and the code stays pending
        }
      } catch {
        // network/other error, leave DONE unlatched + code pending for retry
        retryRedeemSoon();
      } finally {
        redeemInFlightRef.current = false;
      }
    })();
    // inviteTick: a link that arrives mid-session stashes a fresh code + un-latches DONE above,
    // and this dep makes the redeem pass actually re-run for it (after the stash write landed).
  }, [initialized, navState?.key, user?.uid, online, inviteTick]);

  // A link brought them to a beacon: open its chat, at once. No "you're connected" screen first,
  // and no tour on top; someone who has not had the tour is offered it later (lib/tourOffer).
  const arriveAtBeacon = async (beaconId: string) => {
    setPendingBeaconId(beaconId);
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    try {
      const [done, shown] = await Promise.all([getSeen("beacon"), getSeen("beacon_intro")]);
      if (!done && !shown && (await getTourOffer(uid)).state === "none") await setTourOffer(uid, { state: "pending" });
    } catch {}
  };

  useEffect(() => {
    if (!pendingBeaconId || celebrate || !user) return;
    if (pathname === "/" || pathname === "/signup") return;
    const id = pendingBeaconId;
    const t = setTimeout(() => {
      setPendingBeaconId(null);
      track("beacon_opened_from_link");
      // The chat goes first here too: a slow redeem can land after the tour auto-started.
      if (tour.isActive) {
        markTourInterrupted();
        tour.endTour(false);
      }
      // arrive=1: Home keeps trying for a few seconds while the server lets the newcomer in.
      goTab(`/home?beaconId=${encodeURIComponent(id)}&arrive=1` as any);
    }, 300);
    return () => clearTimeout(t);
  }, [pendingBeaconId, celebrate, user, pathname, router]);

  if (!initialized || !navState?.key) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.bg }}>
        {/* StatusBar tracks the app theme app-wide, not just on the login screen. */}
        <StatusBar style={isDark ? "light" : "dark"} />
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      {/* StatusBar tracks the app theme app-wide, so the in-app dark-mode toggle can't
          leave the bar unreadable on non-login screens. */}
      <StatusBar style={isDark ? "light" : "dark"} />
      {/* ErrorBoundary is the white-screen-of-death guard: a render crash anywhere in the
          router stack shows a friendly fallback instead of a blank screen. */}
      <ErrorBoundary>
        {/* contentStyle paints the screen container the theme bg, so a mounting/transitioning route
            never flashes the default WHITE before its own background paints (worst on first mount). */}
        <Stack screenOptions={{ headerShown: false, animation: 'none', contentStyle: { backgroundColor: colors.bg } }} />
        {/* Deferred email-verification UX (email/password accounts created after the epoch):
            grace-period banner, then a hard gate overlay that must cover the whole router stack. */}
        <VerifyEmailGate />
        {/* Minimum-version gate. Renders nothing unless Config/app.minVersion is above this build,
            and fails open on any error, so it is inert until deliberately switched on remotely.
            Mounted after VerifyEmailGate so an out-of-date build wins over the verification UI. */}
        <UpdateRequiredGate />
        <OfflineBanner />
        {/* Link-made friendship celebration: a Modal, so it covers the tutorial overlay too; for a
            new user, dismissing it lands them on the tutorial's first step. */}
        <FriendCelebration
          visible={!!celebrate}
          friendNames={celebrate?.names ?? []}
          variant={celebrate?.variant ?? "first"}
          onDone={() => {
            setCelebrate(null);
            celebrateRef.current = null;
            setTimeout(showFriendNotices, 400); // any notice still waiting (see showFriendNotices)
          }}
        />
        {/* App Store update nudge: checks at launch + on foreground, gated so it never
            covers the login screen or an active tour. */}
        <UpdateModal />
      </ErrorBoundary>
    </View>
  );
}

export default function RootLayout() {
  return (
    <AuthProvider>
      <ThemeProvider>
        <NetworkProvider>
          <OnboardingProvider>
            <WebFrame>
              <TourProvider>
                <Gate />
                <SetupTourDriver />
              </TourProvider>
            </WebFrame>
          </OnboardingProvider>
        </NetworkProvider>
      </ThemeProvider>
    </AuthProvider>
  );
}
