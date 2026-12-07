// components/tutorial/setupTour.tsx
// The onboarding flow, built around the setup bar (TutorialResumeBanner):
//
//   WELCOME (auto-shown once, replayed by the ? button). ONE STORY about ONE beacon, the user's
//     own, with one cast (Maya, Sam, Jordan), start to finish (Brian, 2026-12-03):
//     1. the beacon     tap it for a PRACTICE light (local only, nothing is written). Maya and Sam
//                       answer it a beat later (their fires catch on skins that show people).
//     2. the chat       that beacon's chat: they RSVP'd and are talking; type and they answer
//     3. availability   that beacon's times: the real rows, tappable
//     4. sharing        the Share button under the lit beacon (live: the real sheet with a beacon
//                       lit, an example sheet otherwise), then the web page a texted friend gets,
//                       which works too
//     Everything is local: nothing is written, nobody is notified. The text box and the button
//     never move (SpotlightTour pins both), and every step works for someone who only looks at
//     the picture and reads the bold title.
//     Posts and complaints are NOT here any more: they are taught where they live, by a small
//     card on the Feed (components/tutorial/FeedIntro.tsx).
//   SETUP (one step per unfinished item; also what the setup bar starts, from any screen)
//     add a friend (in the welcome run), plus notifications when started from the setup bar.
//     Notifications are NOT a welcome step: the app asks at the moment it matters (first light),
//     and the setup bar keeps the item.
//     (A username is assigned automatically at signup, see lib/autoUsername, so "pick a username"
//     only ever shows if that assignment failed, e.g. the first launch was offline.)
//     Add a friend is the real Friends page with its real card live under the spotlight. Doing the
//     thing completes the step on its own: the callout flips to a check + "Next up", a success
//     haptic fires, and it moves on.
//   FINALE  back on Home, all of it live (no spotlight): light the beacon for REAL, or open Beacon
//           options first. Lighting it flips the step to the congrats ("It's lit!", Done).
//
// "LATER" leaves the user on the page the step was about (each step's onEnter puts the app there).
// The first time ever, it goes Home instead and points at the ? button (lib/helpHint).
//
// SetupTourDriver (mounted once at the root) does the auto-complete + the finale's live copy, so it
// works no matter which screen is showing.
import { goTab } from "../../lib/nav";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { View, Text, TextInput, Pressable, StyleSheet, ActivityIndicator } from "react-native";
import { doc, setDoc } from "firebase/firestore";
import { db } from "../../firebase.config";
import { router } from "expo-router";
import * as Notifications from "expo-notifications";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "../../providers/ThemeProvider";
import { useAuth } from "../../providers/AuthProvider";
import { useOnboarding, type OnboardingStepKey } from "../../providers/OnboardingProvider";
import { useTour, type TourStep } from "../../providers/TourProvider";
import { getBeaconSkinId, onBeaconSkinChange } from "../../lib/beaconSkinPref";
import { getSkin } from "../../lib/beaconSkins";
import { ensureNotifyPermission, emitNotifyPermissionChange, onNotifyPermissionChange } from "../../lib/notifyPermission";
import { syncPushTokenIfGranted } from "../../lib/push";
import { enableDefaultNotifyFlags } from "../../lib/rsvp";
import { addBrianAsFriend } from "../../lib/addBrian";
import { shareMyFriendLink } from "../../lib/shareInvite";
import { track } from "../../lib/analytics";
import { getSeen, setSeen } from "../../lib/tutorialFlags";
import { takeTourInterrupted } from "../../lib/launchFlags";
import { requestHelpHint } from "../../lib/helpHint";
import { devNotifDecided, devNotifOverride } from "../../lib/devFresh";
import { AvailabilityDemo, ChatDemo, ShareDemo } from "./TourDemos";
import { setTourBeaconLit } from "../../lib/tourShare";
import { success, tap } from "../../utils/haptics";

// ---------- ids ----------

export const WELCOME_BEACON_ID = "welcome-beacon";
export const FINALE_ID = "setup-finale";
const FRIEND_ID = "setup-friend";

// THE TITLES. Each one has to say what is possible on its own, because most people read nothing
// else. Wording is Brian's call: change it here and nowhere else.
const T = {
  beacon: "Light your beacon when you're free",
  friends: "Friends can RSVP and chat",
  times: "Find what time works best",
  text: "Friends without the app can join by text",
  finale: "Now light it for real",
  joined: "Let your friends know you've joined BeKin",
};

type Mission = { id: string; key: OnboardingStepKey; n: number; doneLabel: string; nextLabel: string };
const MISSIONS: Mission[] = [
  { id: "setup-username", key: "username", n: 1, doneLabel: "Username saved", nextLabel: "Pick a username" },
  { id: FRIEND_ID, key: "friend", n: 2, doneLabel: "You've got a friend 🎉", nextLabel: "Add a friend" },
  { id: "setup-notifications", key: "notifications", n: 3, doneLabel: "Notifications are on", nextLabel: "Turn on notifications" },
];

const goFriends = () => goTab("/friends");
const goHome = () => goTab("/home");

// ---------- shared bits ----------

// A finished step: what was decided, in plain words, then what comes next. The beacon is always
// what comes last.
function DoneBody({ after }: { after: OnboardingStepKey }) {
  const { colors } = useTheme();
  const { steps } = useOnboarding();
  const order = MISSIONS.map((m) => m.key);
  const nextKey = order.slice(order.indexOf(after) + 1).find((k) => !steps.find((st) => st.key === k)?.done);
  const next = MISSIONS.find((m) => m.key === nextKey);
  const notifsOn = useNotifsGranted();
  const status =
    after === "notifications"
      ? notifsOn === false
        ? "Notifications are off. You can turn them on anytime in Settings."
        : "Notifications are on."
      : after === "friend"
      ? "Friend added."
      : "Username saved.";
  return (
    <Text style={[s.body, { color: colors.text }]}>
      {status}{next ? ` Next: ${next.nextLabel.toLowerCase()}.` : finaleBeacon.lit ? " That's everything." : " Next: light your beacon."}
    </Text>
  );
}

// ---------- welcome ----------

// "Tap the {noun}" tracks the CURRENT skin (the noun differs per skin: pyre, lighthouse, lanterns…).
function useTapNoun(initialNoun: string): string {
  const [noun, setNoun] = useState(initialNoun);
  useEffect(() => {
    let mounted = true;
    getBeaconSkinId().then((id) => mounted && setNoun(getSkin(id).tap.noun));
    const off = onBeaconSkinChange((id) => setNoun(getSkin(id).tap.noun));
    return () => { mounted = false; off(); };
  }, []);
  return noun;
}

function TapNounBody({ initialNoun }: { initialNoun: string }) {
  const { colors } = useTheme();
  const noun = useTapNoun(initialNoun);
  return (
    <Text style={[s.body, { color: colors.text }]}>
      Tap the {noun}. You check who it goes to, then it lights. This is a test beacon: no notifications are sent.
    </Text>
  );
}

export type WelcomeBeaconCtx = {
  tapNoun: string;
  /** Spotlight headroom above the structure for the current skin's flame (computed by Home). */
  holePadTop: number;
};

/**
 * Step 1, live: Home swaps in the `practiceLit` variant when the practice light happens. Always
 * tappable: while this step shows, Home presents the beacon as unlit and a tap is a practice
 * light, even if the user's real beacon is burning (it comes back when the step is left).
 */
export function makeWelcomeBeaconStep(ctx: WelcomeBeaconCtx, practiceLit: boolean, answered: string[] = []): TourStep {
  const base: TourStep = {
    id: WELCOME_BEACON_ID,
    target: "beacon-logs",
    eyebrow: "WELCOME",
    title: T.beacon,
    body: "",
    placement: "top",
    holePadTop: ctx.holePadTop,
    holePadBottom: -16,
    interactive: true,
    onEnter: goHome,
  };
  if (practiceLit) {
    return {
      ...base,
      title: "It's lit! 🔥",
      // Lit, the spotlight opens up to the whole scene (down to the beacon's own base, no lower):
      // the friends who answer light up out on the hills, and that was happening in the dark.
      holePad: 400,
      holePadBottom: -416,
      body: `${
        answered.length ? `${answered.join(" and ")} ${answered.length === 1 ? "is" : "are"} in. ` : ""
      }This is a test beacon with example friends: no notifications were sent.`,
    };
  }
  return { ...base, body: <TapNounBody initialNoun={ctx.tapNoun} /> };
}

function makeWelcomeFriendsStep(): TourStep {
  return {
    id: "welcome-friends",
    eyebrow: "WELCOME",
    title: T.friends,
    body: "Your beacon's chat. Friends who see it RSVP and talk here, and you do the same on theirs.",
    demo: () => <ChatDemo />,
    onEnter: goHome,
  };
}

function makeWelcomeTimesStep(): TourStep {
  return {
    id: "welcome-times",
    eyebrow: "WELCOME",
    title: T.times,
    body: "Ask friends for their availability: offer a few times and they mark the ones that work.",
    demo: () => <AvailabilityDemo />,
    onEnter: goHome,
  };
}

function makeWelcomeTextStep(): TourStep {
  return {
    id: "welcome-text",
    eyebrow: "WELCOME",
    title: T.text,
    // Brian's wording (2026-12-03).
    body: "Share lets you send texts to friends who don't have the app. They can download the app or use the web version with the given link.",
    demo: () => <ShareDemo />,
    onEnter: goHome,
  };
}

// ---------- setup steps ----------

// The friend link went out during this run of the tour. Module-level so it survives the callout
// re-rendering when the step's button flips from "Skip for now" to "Next".
let linkSentThisRun = false;
// "Add Brian" was tapped and he is a friend (he may already have been): the button says so.
let brianAdded = false;

function FriendStepBody() {
  const { colors } = useTheme();
  const { user, profile } = useAuth();
  const { onlyStarterFriend } = useOnboarding();
  const { updateStepById } = useTour();
  const hasUsername = !!profile?.username?.trim();
  const [busy, setBusy] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [sent, setSent] = useState(linkSentThisRun);
  const [err, setErr] = useState<string | null>(null);
  const [addedBrian, setAddedBrian] = useState(brianAdded);
  // An email sign-up has no real name on file, so friends would see a handle made from the email
  // address (on the invite card, in pushes, in a shared beacon's text). Show what they'll see and
  // let it be fixed right here, before the first link goes out. Hidden when a name is already set.
  const displayName = profile?.displayName?.trim() || "";
  const [nameTouched, setNameTouched] = useState(false);
  const [nameEdit, setNameEdit] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [nameBusy, setNameBusy] = useState(false);
  const showName = hasUsername && !sent && (!displayName || nameTouched);
  const saveName = async () => {
    const next = nameDraft.trim().slice(0, 40);
    if (!next || !user?.uid || nameBusy) {
      setNameEdit(false);
      return;
    }
    setNameBusy(true);
    try {
      await setDoc(doc(db, "Profiles", user.uid), { displayName: next }, { merge: true });
      setNameTouched(true);
      setNameEdit(false);
    } catch {
      setErr("Couldn't save your name. Try again in a sec.");
    } finally {
      setNameBusy(false);
    }
  };
  const share = async () => {
    if (sharing || !user?.uid) return;
    tap();
    setErr(null);
    setSharing(true);
    const res = await shareMyFriendLink(user.uid, null, "tour");
    setSharing(false);
    if (res === "no-code") setErr("Couldn't get your link. Check your connection and try again.");
    if (res === "shared" || res === "copied") {
      // The friend can't accept in real time, so the step can't finish itself here. Say the link
      // went out and turn "Skip for now" (which read as failing the step) into a plain Next.
      success();
      linkSentThisRun = true;
      setSent(true);
      const m = MISSIONS.find((x) => x.id === FRIEND_ID)!;
      updateStepById(FRIEND_ID, { ...makeMissionStep(m, false), cta: "Next", ctaVariant: undefined });
    }
  };
  const addBrian = async () => {
    if (busy) return;
    tap();
    setErr(null);
    setBusy(true);
    const res = await addBrianAsFriend();
    setBusy(false);
    if (res.ok) {
      // Also when he was a friend already: the button must not sit there unchanged after a tap.
      success();
      brianAdded = true;
      setAddedBrian(true);
    } else if (res.error !== "SELF") {
      setErr(res.error === "BLOCKED" ? "You've blocked Brian. Unblock him first." : "Couldn't add Brian. Try again in a sec.");
    }
    // The step itself stays open: it is about the user's own people.
  };
  return (
    <View>
      {sent ? (
        <View style={s.doneRow}>
          <Ionicons name="checkmark-circle" size={26} color={colors.success} />
          <Text style={[s.body, { color: colors.text, flex: 1 }]}>
            Link sent. If your friend joins BeKin with it, you are automatically connected as friends.
          </Text>
        </View>
      ) : (
        <Text style={[s.body, { color: colors.text }]}>
          {hasUsername
            ? "Share your friend link. If your friend joins BeKin with it, you are automatically connected as friends."
            : "You'll need a username first, so pick one at the top. Then share your friend link."}
        </Text>
      )}
      {showName ? (
        nameEdit ? (
          <View style={s.nameRow}>
            <TextInput
              value={nameDraft}
              onChangeText={setNameDraft}
              placeholder="Your name"
              placeholderTextColor={colors.subtle}
              style={[s.nameInput, { color: colors.text, borderColor: colors.border }]}
              autoFocus
              autoCapitalize="words"
              autoCorrect={false}
              maxLength={40}
              returnKeyType="done"
              onSubmitEditing={saveName}
              accessibilityLabel="The name friends will see"
            />
            <Pressable onPress={saveName} hitSlop={8} style={s.nameSave} accessibilityRole="button" accessibilityLabel="Save your name">
              {nameBusy ? (
                <ActivityIndicator color={colors.primary} />
              ) : (
                <Text style={{ color: colors.primary, fontWeight: "700", fontSize: 15 }}>Save</Text>
              )}
            </Pressable>
          </View>
        ) : (
          <Pressable
            onPress={() => { tap(); setNameDraft(displayName); setNameEdit(true); }}
            hitSlop={6}
            style={s.nameRow}
            accessibilityRole="button"
            accessibilityLabel="Change the name friends will see"
          >
            <Text style={[s.note, { color: colors.subtle, marginTop: 0, flex: 1 }]}>
              They&apos;ll see you as{" "}
              <Text style={{ color: colors.text, fontWeight: "700" }}>{displayName || profile?.username}</Text>.{" "}
              <Text style={{ color: colors.primary, fontWeight: "700" }}>Change</Text>
            </Text>
          </Pressable>
        )
      ) : null}
      {/* No Share button here: the real one is on the Friends card under the spotlight. */}
      {/* Brian is the extra: someone to see content from while nobody else is here yet. */}
      {onlyStarterFriend || addedBrian ? (
        <View style={s.addedRow}>
          <Ionicons name="checkmark-circle" size={18} color={colors.success} />
          <Text style={[s.quietTxt, { color: colors.text }]}>Added Brian</Text>
        </View>
      ) : (
        <Pressable
          onPress={addBrian}
          disabled={!hasUsername || busy}
          style={({ pressed }) => [s.quietBtn, (!hasUsername || busy) && { opacity: 0.5 }, pressed && { opacity: 0.7 }]}
          accessibilityRole="button"
          accessibilityLabel="Add Brian, the creator of BeKin, as a friend"
        >
          {busy ? (
            <ActivityIndicator color={colors.primary} />
          ) : (
            <Text style={[s.quietTxt, { color: colors.subtle }]}>
              Add Brian, BeKin&apos;s creator
            </Text>
          )}
        </Pressable>
      )}
      {err ? <Text style={[s.note, { color: colors.error }]}>{err}</Text> : null}
    </View>
  );
}

// The OS prompt straight from the button the user just tapped (no extra "are you sure" alert). A
// permanently denied permission falls back to ensureNotifyPermission's open-Settings path.
async function turnOnNotifications(): Promise<void> {
  try {
    const perm = await Notifications.getPermissionsAsync();
    let granted = perm.granted;
    if (!granted && perm.canAskAgain) {
      granted = (await Notifications.requestPermissionsAsync()).granted;
      if (granted) {
        try { await syncPushTokenIfGranted(); } catch { /* ignore */ }
      }
      track("notif_permission", { granted, source: "tour" });
    } else if (!granted) {
      granted = await ensureNotifyPermission();
    }
    devNotifDecided();
    emitNotifyPermissionChange(); // a denial also resolves the step (it can't be asked again)
    if (granted) await enableDefaultNotifyFlags();
  } catch {
    // best effort; Settings has the toggles
  }
}

/** null until the OS has answered: nothing is drawn for a state that is not known yet (the green
 *  button used to flash on every load for people who already had notifications on). */
function useNotifsGranted(): boolean | null {
  const [granted, setGranted] = useState<boolean | null>(null);
  useEffect(() => {
    let mounted = true;
    const check = () =>
      Notifications.getPermissionsAsync()
        .then((p) => mounted && setGranted(devNotifOverride() ?? !!p.granted))
        .catch(() => mounted && setGranted(false));
    check();
    const off = onNotifyPermissionChange(check);
    return () => { mounted = false; off(); };
  }, []);
  return granted;
}

function NotifStepBody() {
  const { colors } = useTheme();
  const granted = useNotifsGranted();
  const [busy, setBusy] = useState(false);
  return (
    <View>
      <Text style={[s.body, { color: colors.text }]}>
        Get a ping when a friend lights a beacon, and when someone chats in a beacon you&apos;re in.
      </Text>
      {granted === null ? null : granted ? (
        <View style={[s.doneRow, { marginTop: 12 }]}>
          <Ionicons name="checkmark-circle" size={22} color={colors.success} />
          <Text style={[s.body, { color: colors.text, flex: 1 }]}>Notifications are on.</Text>
        </View>
      ) : (
        <Pressable
          onPress={async () => {
            if (busy) return;
            tap();
            setBusy(true);
            await turnOnNotifications();
            setBusy(false);
          }}
          style={({ pressed }) => [s.actionBtn, { backgroundColor: colors.success }, pressed && { opacity: 0.85 }]}
          accessibilityRole="button"
          accessibilityLabel="Turn on notifications"
        >
          {busy ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <>
              <Ionicons name="notifications" size={18} color="#fff" />
              <Text style={[s.actionTxt, { color: "#fff" }]}>Turn on notifications</Text>
            </>
          )}
        </Pressable>
      )}
    </View>
  );
}

// Where each mission sits among the ones actually being shown this run ("SETUP · 1 OF 2"), set
// when the steps are built so the live done-state swap (SetupTourDriver) keeps the same numbering.
const shownAt = new Map<string, { pos: number; total: number }>();

function makeMissionStep(m: Mission, done: boolean): TourStep {
  const at = shownAt.get(m.id);
  const eyebrow = at && at.total > 1 ? `SETUP · ${at.pos} OF ${at.total}` : "SETUP";
  // Back is never hidden: a finished step that is stepped back into just shows its check and Next
  // (the driver celebrates each one once, and its auto-advance is a no-op off the step).
  const common = { id: m.id, eyebrow } as const;
  const where: Partial<TourStep> =
    m.key === "username"
      ? { target: "friends-username", placement: "below", belowGap: 10, interactive: true, onEnter: goFriends }
      : m.key === "friend"
      ? // The real Friends page, its add-a-friend card live in the spotlight under the pinned text
        // box (app/friends.tsx moves the card clear of the box).
        { target: "friends-add-card", placement: "top", interactive: true, onEnter: goFriends }
      : {}; // notifications: the action is in the text box itself, so no target and no trip to another screen
  const title = m.key === "username" ? "Pick a username" : m.key === "friend" ? "Add a friend" : "Turn on notifications";
  // Done: the same title with a green check after it, and what was decided in the body.
  if (done) {
    return { ...common, ...where, title, titleCheck: true, body: <DoneBody after={m.key} />, cta: "Next" };
  }
  const body: React.ReactNode =
    m.key === "username" ? "It's how friends find and add you. Type one, then tap Save." : m.key === "friend" ? <FriendStepBody /> : <NotifStepBody />;
  // "Next", looking exactly like every other step's Next: same label, same spot, same fill.
  return { ...common, ...where, title, body, cta: "Next" };
}

// ---------- finale ----------

// What Home knows and the finale needs: whether the real beacon is lit. Home keeps this current
// (setFinaleBeacon) and refreshes the step.
const finaleBeacon = { lit: false, holePadTop: 70, firstRun: false, test: false, ownNote: false };
/** The note a first beacon goes out with, unless they wrote their own (Brian's wording). */
export const JOINED_MESSAGE = "Hi! I just joined BeKin!";
/** This run is somebody getting set up (not a replay from the ? button): Home fills in JOINED_MESSAGE. */
export const finaleIsFirstRun = () => finaleBeacon.firstRun;

// A setup-bar run with the beacon already lit has no light step, so its last mission IS the end.
// The driver then ends the tour and tells Home, which shows the same small "Setup complete".
let runEndsOnMissions = false;
const setupCompleteSubs = new Set<() => void>();
export function onSetupComplete(cb: () => void): () => void {
  setupCompleteSubs.add(cb);
  return () => { setupCompleteSubs.delete(cb); };
}
export function setFinaleBeacon(next: { lit: boolean; holePadTop: number; test?: boolean; ownNote?: boolean }) {
  finaleBeacon.lit = next.lit;
  // What Beacon options is set to right now, so the text never promises a note or a notification
  // that this light will not send.
  finaleBeacon.test = !!next.test;
  finaleBeacon.ownNote = !!next.ownNote;
  setTourBeaconLit(next.lit);
  finaleBeacon.holePadTop = next.holePadTop;
}

function FinaleBody({ lit }: { lit: boolean }) {
  const { colors } = useTheme();
  const noun = useTapNoun("beacon");
  return (
    <Text style={[s.body, { color: colors.text }]}>
      {lit
        ? "Tap it again whenever you want to put it out."
        : finaleBeacon.test
        ? `Tap the ${noun} to light it. Beacon options is set to test, so nobody is notified.`
        : finaleBeacon.firstRun && finaleBeacon.ownNote
        ? `Tap the ${noun} to light it. It goes out with your note. You can change it in Beacon options, or choose test there and nobody is notified.`
        : finaleBeacon.firstRun
        ? `Tap the ${noun} to light it. It goes out with the note "${JOINED_MESSAGE}" You can change the note in Beacon options, or choose test there and nobody is notified.`
        : `Tap the ${noun}. Your friends on BeKin are notified, and you can then reach out to people outside the app too. Want to try it first? Choose test in Beacon options and nobody is notified.`}
    </Text>
  );
}

/**
 * The last step. NO spotlight: `interactive` with no target is SpotlightTour's free mode, which
 * blocks nothing, so all of Home is live under the text box. The user can tap the beacon (a REAL
 * light, to the audience they chose; the step then turns into the congrats) or open Beacon options first
 * (Home takes the text box off the screen while that sheet is open and rings the "test" chip).
 */
export function makeFinaleStep(allDone: boolean): TourStep {
  const lit = finaleBeacon.lit;
  return {
    id: FINALE_ID,
    eyebrow: allDone ? "ALL SET" : "SETUP",
    // Lit here means it was burning already (lighting it ON this step ends the tour, see Home), so
    // this says what is true and congratulates nobody for pressing Next.
    // Set to test, neither "let your friends know" nor "for real" is true.
    title: lit ? "Your beacon is lit" : finaleBeacon.test ? "Light your beacon" : finaleBeacon.firstRun ? T.joined : T.finale,
    // Top right: "Later" until it is lit. Lit, the bottom button is Done, so the corner is empty
    // rather than a second Done.
    hideDismiss: lit,
    interactive: true,
    onEnter: goHome,
    body: <FinaleBody lit={lit} />,
    // Unlit, the action is the beacon itself, so the button only points at it ("Later" is top
    // right). Lit, it is Done. Back works either way.
    ...(lit ? { cta: "Done" } : { cta: "Tap your beacon to light it", ctaDisabled: true }),
  };
}

// ---------- starting it ----------

type StartOpts = { onClose?: () => void };

export function useSetupTour() {
  const { startTour } = useTour();
  const onboarding = useOnboarding();
  const missing = MISSIONS.filter((m) => !onboarding.steps.find((st) => st.key === m.key)?.done);

  // withFinale = end on the beacon. The setup bar's run leaves that step out when the beacon is
  // already burning: a step for something already done is not shown.
  const setupSteps = (list: Mission[] = missing, withFinale = true): TourStep[] => {
    linkSentThisRun = false;
    shownAt.clear();
    list.forEach((m, i) => shownAt.set(m.id, { pos: i + 1, total: list.length }));
    return [...list.map((m) => makeMissionStep(m, false)), ...(withFinale ? [makeFinaleStep(false)] : [])];
  };
  const handlers = (opts?: StartOpts) => ({
    onFinish: () => {
      success();
      setSeen("beacon");
      track("tutorial_complete");
    },
    onClose: () => {
      // Closed for a notification (lib/launchFlags): not seen, so it comes back next launch.
      if (!takeTourInterrupted()) {
        setSeen("beacon_intro");
        setSeen("first_tour_done");
      }
      opts?.onClose?.();
    },
    // "Later". Each step's onEnter already put the app on the page it is about (Home, Feed, New
    // Post, Friends), so leaving normally means staying put. The FIRST early exit ever is the
    // exception: go Home and point at the ? button so they know where the tour lives.
    onDismiss: () => {
      void getSeen("skip_hint").then((shown) => {
        if (shown) return;
        void setSeen("skip_hint");
        goHome();
        requestHelpHint();
      });
    },
  });

  /** From the setup bar (any screen): straight into the first unfinished item. */
  const startSetup = useCallback(
    (opts?: StartOpts) => {
      if (!missing.length) return;
      finaleBeacon.firstRun = true;
      runEndsOnMissions = finaleBeacon.lit;
      startTour(setupSteps(missing, !finaleBeacon.lit), { dismissLabel: "Later", ...handlers(opts) });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [startTour, missing.map((m) => m.key).join("|")]
  );

  /** First launch (auto) and the ? button: the welcome beats, then setup if anything's left. */
  const startWelcome = useCallback(
    (ctx: WelcomeBeaconCtx & StartOpts & { isReplay?: boolean }) => {
      // Notifications are asked when they matter (the first light), not as a tour step; the setup
      // bar keeps the item. The run always ends on the beacon (the finale), even with nothing left.
      const inTour = missing.filter((m) => m.key !== "notifications");
      const steps: TourStep[] = [
        makeWelcomeBeaconStep(ctx, false),
        makeWelcomeFriendsStep(),
        makeWelcomeTimesStep(),
        makeWelcomeTextStep(),
        // No "now light it" step for a beacon that is already burning.
        ...setupSteps(inTour, !finaleBeacon.lit),
      ];
      finaleBeacon.firstRun = !ctx.isReplay;
      runEndsOnMissions = false;
      if (!ctx.isReplay) track("tutorial_begin");
      startTour(steps, {
        isReplay: ctx.isReplay,
        dismissLabel: missing.length ? "Later" : ctx.isReplay ? "Close" : "Skip",
        ...handlers(ctx),
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [startTour, missing.map((m) => m.key).join("|")]
  );

  return { startSetup, startWelcome };
}

// ---------- driver ----------

/**
 * Mounted once at the root (inside Tour + Onboarding providers). While a setup step is showing and
 * its item becomes done (a username saved, a friend added, permission granted), flips the step to
 * done (a check by the title, a success haptic) and moves straight on to the next step. Also keeps the finale's
 * copy honest as items complete.
 */
export function SetupTourDriver() {
  const { isActive, currentStepId, updateStepById, advanceFromStepId, endTour } = useTour();
  const { steps, allDone } = useOnboarding();
  const celebrated = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (isActive) return;
    celebrated.current.clear();
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, [isActive]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const doneSig = steps.map((st) => (st.done ? 1 : 0)).join("");
  useEffect(() => {
    if (!isActive || !currentStepId) return;
    const m = MISSIONS.find((x) => x.id === currentStepId);
    if (!m || celebrated.current.has(m.id)) return;
    if (!steps.find((st) => st.key === m.key)?.done) return;
    celebrated.current.add(m.id);
    const everythingDone = steps.every((st) => st.done);
    const celebrate = (refused = false) => {
      const done = makeMissionStep(m, true);
      const doneStep = refused ? { ...done, titleCheck: false } : done;
      // No "success" screen in between (Brian, 2026-12-02): the check lands by the title with a
      // haptic, and a moment later the next step is simply there. The step only takes its done
      // look (for Back, or when it is the last step and there is nowhere to go) after the move.
      if (!refused) updateStepById(m.id, { ...makeMissionStep(m, false), titleCheck: true });
      success();
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        // advanceFromStepId is a no-op if the user already tapped Next.
        if (runEndsOnMissions && everythingDone) {
          endTour(true);
          setupCompleteSubs.forEach((cb) => cb());
          return;
        }
        advanceFromStepId(m.id);
        updateStepById(m.id, doneStep);
      }, refused ? 0 : 550);
    };
    if (m.key !== "notifications") {
      celebrate();
    } else {
      // "Done" for notifications also covers a refusal (iOS can't ask twice), so don't claim they're on.
      Notifications.getPermissionsAsync()
        .then((p) => celebrate(!p.granted))
        .catch(() => celebrate());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive, currentStepId, doneSig]);

  useEffect(() => {
    if (isActive) updateStepById(FINALE_ID, makeFinaleStep(allDone));
  }, [isActive, allDone, updateStepById]);

  return null;
}

const s = StyleSheet.create({
  body: { fontSize: 15, lineHeight: 22 },
  note: { fontSize: 13, lineHeight: 18, marginTop: 12 },
  doneRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 10, minHeight: 36 },
  nameInput: { flex: 1, fontSize: 15, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 },
  nameSave: { minWidth: 44, minHeight: 36, alignItems: "center", justifyContent: "center" },
  actionBtn: {
    marginTop: 14,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    minHeight: 46,
  },
  actionTxt: { fontSize: 15, fontWeight: "700" },
  quietBtn: { marginTop: 10, minHeight: 36, alignItems: "center", justifyContent: "center" },
  quietTxt: { fontSize: 14, textAlign: "center" },
  addedRow: { marginTop: 10, minHeight: 36, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
});
