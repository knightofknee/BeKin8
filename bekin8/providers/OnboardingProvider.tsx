// providers/OnboardingProvider.tsx
// Tracks the "base setup" the user must finish to actually get value from BeKin: pick a username,
// add a friend, and turn on notifications. Drives the setup bar (which persists until all three are
// done, independent of whether the tour was watched) and the setup tour's auto-advancing steps.
import { DEV_SETUP, devNotifOverride } from "../lib/devFresh";
import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { AppState, Platform } from "react-native";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import * as Notifications from "expo-notifications";
import { db } from "../firebase.config";
import { useAuth } from "./AuthProvider";
import { onNotifyPermissionChange } from "../lib/notifyPermission";
import { track } from "../lib/analytics";

export type OnboardingStepKey = "username" | "friend" | "notifications";

export type OnboardingStep = {
  key: OnboardingStepKey;
  /** Short banner label for the next incomplete step. */
  label: string;
  done: boolean;
};

type OnboardingCtx = {
  steps: OnboardingStep[];
  doneCount: number;
  total: number;
  /** All required steps complete (only meaningful once `loaded`). */
  allDone: boolean;
  /** The earliest incomplete required step, or null when all are done. */
  firstIncomplete: OnboardingStep | null;
  /** True once username, friend count, and notification permission have all been resolved once. */
  loaded: boolean;
  /** Connected to anyone at all, the creator added through "Add Brian" included. */
  hasAnyFriend: boolean;
  /**
   * The only connection is Brian, added through the "Add Brian" button. That is a preview of the
   * app with a friend in it, not the user's own people, so the "friend" step stays open and the
   * prompts to share stay on.
   */
  onlyStarterFriend: boolean;
  /** How many friends of the user's own (the Add-Brian starter not counted). */
  ownFriendCount: number;
  /** Re-check the OS notification permission (call after an in-app enable attempt). */
  refresh: () => void;
};

const DEFAULT: OnboardingCtx = {
  steps: [],
  doneCount: 0,
  total: 3,
  allDone: false,
  firstIncomplete: null,
  loaded: false,
  hasAnyFriend: false,
  onlyStarterFriend: false,
  ownFriendCount: 0,
  refresh: () => {},
};

const Ctx = createContext<OnboardingCtx>(DEFAULT);

export const OnboardingProvider: React.FC<React.PropsWithChildren> = ({ children }) => {
  const { user, profile, profileLoaded } = useAuth();
  // hasFriend = a friend of the user's OWN. The creator added through the "Add Brian" button is
  // counted apart (hasStarter): the server marks that edge `via: 'creator'` and the user's side
  // of the friend doc `starter: true` (functions addFriendMutual).
  const [hasFriend, setHasFriend] = useState(false);
  const [hasStarter, setHasStarter] = useState(false);
  const [ownFriendCount, setOwnFriendCount] = useState(0);
  const [friendLoaded, setFriendLoaded] = useState(false);
  const [notifGranted, setNotifGranted] = useState(false);
  // True when the OS permission is permanently denied (denied AND can no longer prompt). We treat
  // this as "resolved" so the setup banner can complete instead of dead-ending in an OS-Settings
  // alert the user has already refused.
  const [notifBlocked, setNotifBlocked] = useState(false);
  const [notifChecked, setNotifChecked] = useState(false);

  // "Has a friend" from the SAME two sources the friends list unions in, so an existing user with
  // friends never reads as friendless: FriendEdges (participant) AND the denormalized
  // users/{me}/friends subcollection. A MISSING `state` on an edge = a legacy edge, treated as
  // accepted (matching the server's friendUidsOf); requiring state=='accepted' in the query used to
  // miss those and left real users stuck on "Add a friend". Errors resolve to "none".
  useEffect(() => {
    const uid = user?.uid;
    if (!uid) {
      setHasFriend(false);
      setHasStarter(false);
      setOwnFriendCount(0);
      setFriendLoaded(false);
      return;
    }
    // Own friends by uid from each source, and the starter (Add Brian) uids apart. A uid marked as
    // the starter in either source is the starter, so the two sources can't disagree into "own".
    let edgeOwn = new Set<string>();
    let subOwn = new Set<string>();
    let edgeStarter = new Set<string>();
    let subStarter = new Set<string>();
    let edgeReady = false;
    let subReady = false;
    const apply = () => {
      const starter = new Set<string>([...edgeStarter, ...subStarter]);
      const own = new Set([...edgeOwn, ...subOwn].filter((u) => !starter.has(u)));
      setHasFriend(own.size > 0);
      setOwnFriendCount(own.size);
      setHasStarter(starter.size > 0);
      if (edgeReady && subReady) setFriendLoaded(true);
    };
    // array-contains only (no state filter, so no composite index and legacy edges count).
    const unsubEdges = onSnapshot(
      query(collection(db, "FriendEdges"), where("uids", "array-contains", uid)),
      (snap) => {
        const own = new Set<string>();
        const starter = new Set<string>();
        snap.forEach((d) => {
          const data = d.data() as any;
          const st = data?.state;
          if (st !== "accepted" && st != null) return;
          const other = (Array.isArray(data?.uids) ? data.uids : []).find((u: unknown) => u !== uid);
          const key = typeof other === "string" && other ? other : d.id;
          // The creator's own side of these edges is just a friend to him.
          const isStarter = data?.via === "creator" && data?.creatorUid !== uid;
          (isStarter ? starter : own).add(key);
        });
        edgeOwn = own;
        edgeStarter = starter;
        edgeReady = true;
        apply();
      },
      () => {
        edgeOwn = new Set();
        edgeStarter = new Set();
        edgeReady = true;
        apply();
      }
    );
    const unsubSub = onSnapshot(
      collection(db, "users", uid, "friends"),
      (snap) => {
        const own = new Set<string>();
        const starter = new Set<string>();
        snap.forEach((d) => {
          const data = d.data() as any;
          const key = typeof data?.uid === "string" && data.uid ? data.uid : d.id;
          (data?.starter === true ? starter : own).add(key);
        });
        subOwn = own;
        subStarter = starter;
        subReady = true;
        apply();
      },
      () => {
        subOwn = new Set();
        subStarter = new Set();
        subReady = true;
        apply();
      }
    );
    return () => {
      unsubEdges();
      unsubSub();
    };
  }, [user?.uid]);

  // OS notification permission, re-checked on mount, on user change, and whenever the app returns
  // to the foreground (so returning from iOS Settings clears the step). `refresh` covers the
  // in-app enable, which on iOS shows a modal that doesn't fire an AppState change.
  const checkNotif = useCallback(async () => {
    if (Platform.OS === "web") {
      // No push on the web build, so there's nothing to set up: the step counts as done.
      setNotifGranted(true);
      setNotifChecked(true);
      return;
    }
    try {
      const perm = await Notifications.getPermissionsAsync();
      setNotifGranted(!!perm.granted);
      setNotifBlocked(!perm.granted && !perm.canAskAgain);
    } catch {
      /* leave previous value */
    } finally {
      setNotifChecked(true);
    }
  }, []);

  useEffect(() => {
    checkNotif();
  }, [checkNotif, user?.uid]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") checkNotif();
    });
    return () => sub.remove();
  }, [checkNotif]);

  // Any in-app permission grant (tour, Settings toggles, per-friend/all-friends notify, the
  // post-beacon prompt) emits this so the banner updates without waiting for a foreground.
  useEffect(() => onNotifyPermissionChange(checkNotif), [checkNotif]);

  // Funnel: the moment this account goes from no friends to one (once per device session).
  const hadFriendRef = React.useRef<boolean | null>(null);
  useEffect(() => {
    if (!friendLoaded) {
      hadFriendRef.current = null;
      return;
    }
    if (hadFriendRef.current === false && hasFriend) track("friend_added", { first: true });
    hadFriendRef.current = hasFriend;
  }, [friendLoaded, hasFriend]);

  const hasUsername = !!profile?.username?.trim();
  const steps: OnboardingStep[] = [
    { key: "username", label: "Pick a username", done: hasUsername },
    { key: "friend", label: "Add a friend", done: DEV_SETUP?.friend ?? hasFriend },
    { key: "notifications", label: "Turn on notifications", done: devNotifOverride() ?? (notifGranted || notifBlocked) },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  const firstIncomplete = steps.find((s) => !s.done) ?? null;
  const loaded = profileLoaded && friendLoaded && notifChecked;
  const allDone = loaded && doneCount === steps.length;

  return (
    <Ctx.Provider
      value={{
        steps,
        doneCount,
        total: steps.length,
        allDone,
        firstIncomplete,
        loaded,
        hasAnyFriend: hasFriend || hasStarter,
        onlyStarterFriend: hasStarter && !hasFriend,
        ownFriendCount,
        refresh: checkNotif,
      }}
    >
      {children}
    </Ctx.Provider>
  );
};

export const useOnboarding = () => useContext(Ctx);
