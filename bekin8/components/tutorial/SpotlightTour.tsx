// components/tutorial/SpotlightTour.tsx
// The visual layer of the coach-mark tour: dims the screen with a hole punched around the
// current step's target element, draws a highlight ring, and shows a callout with copy + nav.
// Rendered at the root (by TourProvider) so it sits above everything, including the tab bar.
import React, { useEffect, useRef, useState } from "react";
import {
  Image,
  View,
  Text,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  Keyboard,
  Platform,
  AccessibilityInfo,
  findNodeHandle,
} from "react-native";
import type { ImageSourcePropType } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "../../providers/ThemeProvider";
import { tap, success } from "../../utils/haptics";

export type Rect = { x: number; y: number; width: number; height: number };

export type TourStep = {
  /** Key of a registered target to spotlight. Omit for a centered, no-target step. */
  target?: string;
  /** Stable identifier so a screen can react to which step is active (e.g. advance on sheet close). */
  id?: string;
  title: string;
  body: React.ReactNode;
  cta?: string;
  /** One-shot side effect on entering the step (e.g. open the options sheet / navigate). */
  onEnter?: () => void | Promise<void>;
  /**
   * When true, taps inside the spotlight hole pass through to the real element so the user can
   * edit/toggle it without ending the tour. Only the dimmed area is blocked, and only once the
   * hole is actually drawn (until then the whole screen is shielded). Combined with no `target`,
   * this becomes a "free interaction" step: a floating callout that blocks nothing, so the user
   * can use the whole screen underneath (e.g. fill in the beacon options sheet).
   */
  interactive?: boolean;
  /**
   * When true, tapping the spotlighted element ADVANCES the tour instead of triggering the real
   * element, used when the very next step opens/navigates to what this step points at.
   */
  advanceOnTargetTap?: boolean;
  /**
   * Force the callout slot instead of auto-deciding. 'top' = fixed top slot (for a step whose content
   * sits BELOW the spotlight). 'low' = fixed bottom slot. 'below' = anchored JUST UNDER the highlighted
   * target and grown downward (as high as possible without covering it), with `belowGap` revealing a
   * peek of what's beneath the target for orientation. 'center' = vertically centered (target-less
   * cards: the setup intro, the notifications ask, the finale).
   */
  placement?: "top" | "low" | "below" | "center";
  /** For placement 'below': px between the anchor's bottom and the callout top (default 12). */
  belowGap?: number;
  /** For placement 'below': anchor the callout below THIS target's rect instead of the spotlighted
   * target's, so several steps can share one callout height. The ring still tracks `target`. */
  belowTarget?: string;
  /**
   * Extra spotlight padding ABOVE the target rect (px). Use when something drawn outside the target
   * should still be inside the highlight, e.g. the beacon flame towers well above the logs/structure
   * it's measured on, so the hole + ring need to reach up to enclose it.
   */
  holePadTop?: number;
  /**
   * Adjust the spotlight's BOTTOM edge (px; negative pulls it UP). Use to keep the hole/ring off an
   * element that sits just below the target, e.g. the "Open beacon chat" button under the logs.
   */
  holePadBottom?: number;
  /**
   * Extra spotlight padding on ALL sides (px), on top of the default. Use to give the ring a clear gap
   * from the target when the target is large or the same color as the ring (e.g. the blue "Open beacon
   * chat" button, which otherwise reads as one solid blue shape with the ring).
   */
  holePad?: number;
  /**
   * Gate the CTA (Next/Done/custom): renders greyed/disabled and can't be tapped. Hosts flip it
   * live via updateStepById (e.g. the speed tour's username/friend/light gates, the guided
   * first-beacon Done).
   */
  ctaDisabled?: boolean;
  /** Short line rendered UNDER the nav row while ctaDisabled, explaining what unlocks it
   *  (e.g. "1 friend is needed to continue."). Also spoken as the disabled CTA's a11y hint. */
  ctaDisabledNote?: string;
  /** Replaces the default "STEP X OF N" eyebrow (e.g. "WELCOME", "SETUP · 2 OF 3"). */
  eyebrow?: string;
  /** 'tonal' = a soft outlined CTA, for steps whose real action is IN the app (or in the body) and
   *  the button is only the way past it ("Skip for now"). Default 'primary'. */
  ctaVariant?: "primary" | "tonal";
  /** A green check right after the title: this step's thing is done. */
  titleCheck?: boolean;
  /** Center the title (centered cards with a centered hero icon, like the finale). */
  titleCenter?: boolean;
  /** The top-right link reads "Done" and FINISHES the tour (instead of "Later", which leaves it):
   *  for a last step whose work is complete. */
  dismissDone?: boolean;
  /** Hide the top-right dismiss link (the finale, where "Later" makes no sense: Done ends it). */
  hideDismiss?: boolean;
  /**
   * A picture of the REAL screen this step is about (a capture of the app, see assets/tour), shown
   * in the space between the text box and the button. For steps with no live target.
   */
  picture?: ImageSourcePropType;
  /**
   * A WORKING, local-only demo of the real thing this step is about (components/tutorial/TourDemos),
   * drawn in the same area as `picture`: from under the text box down to the button. It takes
   * touches, is clipped to that area, and gets exactly that area's size (flex: 1), so a demo taller
   * than the area scrolls itself. A function is called on each render of the step.
   */
  demo?: React.ReactNode | (() => React.ReactNode);
  /** Hide Back on this step even when there's history (setup steps auto-advance once done, so
   *  stepping back into one would just bounce forward again). */
  hideBack?: boolean;
};

type Props = {
  steps: TourStep[];
  index: number;
  canBack: boolean;
  measureTarget: (key: string) => Promise<Rect | null>;
  onNext: () => void;
  onPrev: () => void;
  onSkip: () => void;
  /** Replay run (tour already completed/skipped once): the dismiss button reads "Close" instead of
   *  "Skip tour", since a returning user isn't skipping onboarding, just leaving. */
  isReplay?: boolean;
  /** Size of the area the overlay covers (the provider's root). Falls back to the window. */
  frame?: { width: number; height: number } | null;
  /** Overrides the dismiss label entirely (the setup tour uses "Later": the setup bar keeps it). */
  dismissLabel?: string;
  /** Draw nothing (the tour stays where it is): a host's own sheet is open over the screen and
   *  the text box would cover it. See TourProvider's setTourHidden. */
  hidden?: boolean;
  /** Reports where the fixed text box ends (px from the top of the frame), so a screen can keep
   *  the thing it shows under the spotlight clear of it. */
  onCalloutBottom?: (y: number) => void;
};

const DIM = "rgba(0,0,0,0.62)";
// Every text box is at least this tall (eyebrow + a two-line title + a two-line body), so the
// title and the picture under it sit at the same height on every step.
const CALLOUT_MIN_H = 200;
const PAD = 8;

// Strip emoji from the SPOKEN step title so VoiceOver/TalkBack don't read "fire"/"party popper" after
// the sentence. The displayed title keeps its emoji; this is only for announceForAccessibility.
const stripEmoji = (s: string) =>
  s.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{FE0F}\u{200D}]/gu, "").replace(/\s+/g, " ").trim();

const BACK_W = 92;

export default function SpotlightTour({ steps, index, canBack, measureTarget, onNext, onPrev, onSkip, isReplay = false, dismissLabel, frame, hidden = false, onCalloutBottom }: Props) {
  const { colors } = useTheme();
  const win = useWindowDimensions();
  const W = frame?.width ?? win.width;
  const H = frame?.height ?? win.height;
  const insets = useSafeAreaInsets();
  const [rect, setRect] = useState<Rect | null>(null);
  // The step index the current `rect` was measured for. Just after a step change (before the new
  // target is measured) this lags `index`; we keep drawing the PREVIOUS ring (no full-screen dim
  // flash) but treat the hole as "not fresh" so taps stay blocked until the new rect lands, then snap.
  const rectForIdxRef = useRef(-1);
  // Optional SECOND measured rect: a step can anchor its 'below' callout under a different element than
  // the one it spotlights (e.g. several Friends steps share one height under the request field).
  const [belowRect, setBelowRect] = useState<Rect | null>(null);
  const belowRectForIdxRef = useRef(-1);
  const [kbHeight, setKbHeight] = useState(0);
  // TOP vs LOW slot, latched once per step from the first (keyboard-closed) measurement so focusing
  // a field mid-step, which shifts the sheet up, can't flip the callout's slot. null until latched.
  const [useLowLocked, setUseLowLocked] = useState<boolean | null>(null);
  const titleRef = useRef<Text>(null);
  // Rendered height of the callout, so a TOP-slot step's extra ring headroom (the flame room above
  // the beacon) can stop just under the box instead of running beneath it on shorter screens.
  const [calloutH, setCalloutH] = useState(0);

  useEffect(() => {
    const show = Keyboard.addListener(
      Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow",
      (e) => setKbHeight(e.endCoordinates?.height ?? 0)
    );
    const hide = Keyboard.addListener(
      Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide",
      () => setKbHeight(0)
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  const step = steps[index];
  const isLast = index === steps.length - 1;
  const total = steps.length;
  const current = index + 1;
  // Always say where you are (Brian, 2026-12-01). A step's own eyebrow only shows on a one-step tour.
  const eyebrowText = total > 1 ? `STEP ${current} OF ${total}` : step?.eyebrow ?? `STEP ${current} OF ${total}`;

  // On each step: reset to a clean keyboard baseline, run the side effect, and announce it for
  // assistive tech. The target MEASUREMENT / spotlight tracking lives in the next effect.
  useEffect(() => {
    // Keep the previous ring drawn during the re-measure (avoids the full-screen dim FLASH that read as
    // the real between-step clunk); interaction stays gated on a FRESH measurement (rectForIdxRef).
    // Clear it for a target-less step, and for a 'below' step (whose callout is positioned FROM the
    // target, so a stale rect would briefly anchor it to the wrong place; we hide the callout instead).
    if (!step?.target || step.placement === "below") setRect(null);
    setBelowRect(null);
    setUseLowLocked(null);
    // No transition between steps, the callout swaps content in place (instant). An instant cut is
    // crisp and the eye tracks the moving spotlight ring. Blur whatever input was focused and collapse
    // the keyboard so the new step's callout isn't pinned low by a stale keyboard height.
    Keyboard.dismiss();
    setKbHeight(0);
    Promise.resolve(step?.onEnter?.()).catch(() => {});

    if (!step) return;
    AccessibilityInfo.announceForAccessibility(`${stripEmoji(step.title)}. ${eyebrowText.toLowerCase()}`);
    const a11yTimer = setTimeout(() => {
      // findNodeHandle throws on web (the web build at waldgrave.com/bekin/app); native only.
      const node = Platform.OS !== "web" && titleRef.current && findNodeHandle(titleRef.current);
      if (node) AccessibilityInfo.setAccessibilityFocus(node);
    }, 250);
    return () => clearTimeout(a11yTimer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index]);

  // Measure the step's target and keep the spotlight on it. Polls every 180ms WHILE the target is
  // moving (e.g. the sheet sliding open), then SETTLES: once the rect is stable for a short window it
  // STOPS, so a static step costs nothing (no perpetual measureInWindow churn). Re-arms on step change
  // and on keyboard show/hide (kbHeight), which is when the sheet actually shifts. A not-yet-measured
  // target never advances the tour, until a rect lands we show the centered fallback callout.
  useEffect(() => {
    if (!step?.target) return;
    let cancelled = false;
    let pollTimer: ReturnType<typeof setTimeout> | undefined;
    let stable = 0;
    let lastR: Rect | null = null;
    let lastBR: Rect | null = null;
    const SETTLE = 8; // ~1.4s of no movement → stop (the 220ms sheet slide is tracked first, then settles)
    const near = (a: Rect | null, b: Rect) =>
      !!a &&
      Math.abs(a.x - b.x) < 0.5 &&
      Math.abs(a.y - b.y) < 0.5 &&
      Math.abs(a.width - b.width) < 0.5 &&
      Math.abs(a.height - b.height) < 0.5;
    const poll = async () => {
      if (cancelled) return;
      const r = await measureTarget(step.target!);
      if (cancelled) return;
      if (r && r.width > 0) {
        const same = near(lastR, r);
        const alreadyFresh = rectForIdxRef.current === index;
        lastR = r;
        // FIRST paint waits for TWO consecutive matching measures: pages that reposition right
        // after a step change (auto-scroll on Friends) otherwise flash the ring at the pre-scroll
        // spot and visibly shift it. Once painted, keep tracking movement live.
        if (same || alreadyFresh) {
          rectForIdxRef.current = index; // this step's target is measured + stable → ring is "fresh"
          setRect((prev) => (near(prev, r) ? prev : r));
          // Latch the slot from the first keyboard-closed measurement so a later keyboard-driven
          // sheet shift can't flip TOP↔LOW mid-step.
          setUseLowLocked((v) => (v == null ? r.y - PAD < insets.top + 12 + 260 : v));
          let movedB = false;
          if (step.belowTarget) {
            const br = await measureTarget(step.belowTarget);
            if (!cancelled && br && br.width > 0) {
              belowRectForIdxRef.current = index;
              movedB = !near(lastBR, br);
              lastBR = br;
              if (movedB) setBelowRect((prev) => (near(prev, br) ? prev : br));
            }
          }
          stable = same && !movedB ? stable + 1 : 0;
        } else {
          stable = 0; // moving (or first sight): hold off painting until it holds still
        }
      } else {
        stable = 0; // not measured yet; keep trying
      }
      // Pre-paint: retry FAST so the stability gate only costs ~80ms. After painting: never stop
      // tracking entirely; past the settle window drop to a slow poll so the ring stays glued to a
      // target the user scrolls under the hole instead of freezing on a stale position.
      if (!cancelled) {
        const delay = rectForIdxRef.current !== index ? 80 : stable < SETTLE ? 180 : 450;
        pollTimer = setTimeout(poll, delay);
      }
    };
    poll();
    return () => {
      cancelled = true;
      if (pollTimer) clearTimeout(pollTimer);
    };
    // step?.target: a LIVE step swap (updateStepById) can change the target in place (the speed
    // tour's light step flips from the logs to the options CTA); re-arm the poll for it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, kbHeight, step?.target]);

  // Callout + ring appear TOGETHER on target steps: the callout is held until the hole is fresh
  // (see calloutHidden), and this timeout is the fallback so a target that never measures can't
  // leave the tour invisible.
  const [revealTimedOut, setRevealTimedOut] = useState(false);
  useEffect(() => {
    setRevealTimedOut(false);
    if (!steps[index]?.target) return;
    const t = setTimeout(() => setRevealTimedOut(true), 1200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index]);

  // Announce to screen readers when ANY gated CTA UNLOCKS. Hosts enable it via updateStepById at
  // the SAME index, which the per-step announce (keyed on [index]) does not catch, so a VoiceOver
  // user would otherwise get no signal that the action became available. Tracks the index too, so
  // stepping from a gated step to an ungated one is not misread as an unlock.
  const prevCtaGateRef = useRef<{ index: number; disabled: boolean }>({ index: -1, disabled: true });
  useEffect(() => {
    const prev = prevCtaGateRef.current;
    const nowDisabled = !!step?.ctaDisabled;
    prevCtaGateRef.current = { index, disabled: nowDisabled };
    if (prev.index !== index) return; // a step change, not an in-place unlock
    if (prev.disabled && !nowDisabled && step) {
      AccessibilityInfo.announceForAccessibility("You can continue now.");
    }
  }, [index, step?.ctaDisabled, step?.id]);

  // Where the fixed text box ends, for screens that place their content under it.
  const calloutBottomY = insets.top + 12 + Math.max(calloutH, step?.placement === "below" ? 0 : CALLOUT_MIN_H);
  useEffect(() => {
    onCalloutBottom?.(calloutBottomY);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [calloutBottomY]);

  if (!step || hidden) return null;

  const goNext = () => {
    if (isLast) success();
    else tap();
    onNext();
  };
  const goBack = () => {
    tap();
    onPrev();
  };
  const skip = () => {
    tap();
    onSkip();
  };
  // Any step's CTA can be gated (username/friend/light gates in the speed tour, the guided
  // first-beacon Done in the full tour). Hosts re-evaluate it live via updateStepById.
  const ctaDisabled = !!step.ctaDisabled;

  // Hole geometry, symmetric padding clamped to the viewport on every axis, so the ring always
  // contains the FULL measured target (never crops the top to satisfy a bottom-overflow clamp).
  // holeBottom/holeRight are floored to hy/hx so an off-screen target can't yield a negative size.
  // EDGE is the minimum gap between the ring and the screen edge: full-width cards (Friends, Settings)
  // used to put the 2px ring right ON the screen edge, where it read as clipped. Vertically the hole
  // stays below the status bar and above the tab bar.
  const EDGE = 4;
  const xtra = step.holePad ?? 0; // extra padding on all sides (a clear gap from same-color targets)
  let hy = rect ? Math.max(insets.top + EDGE, rect.y - PAD - xtra - (step.holePadTop ?? 0)) : 0;
  if (rect && step.placement === "top" && calloutH > 0) {
    // Trim only the HEADROOM: the ring never starts below the target's own top.
    hy = Math.max(hy, Math.min(rect.y - PAD, insets.top + 12 + calloutH + 8));
  }
  const holeBottom = rect ? Math.max(hy, Math.min(H - EDGE, rect.y + rect.height + PAD + xtra + (step.holePadBottom ?? 0))) : 0;
  const hh = holeBottom - hy;
  const hx = rect ? Math.max(EDGE, rect.x - PAD - xtra) : 0;
  const holeRight = rect ? Math.max(hx, Math.min(W - EDGE, rect.x + rect.width + PAD + xtra)) : 0;
  const hw = holeRight - hx;

  // True only once THIS step's target has been measured (not a stale ring kept from the previous step
  // for visual continuity). Position + interaction key off this so nothing ever reads a stale rect.
  const hasFreshHole = !!rect && rectForIdxRef.current === index;
  // Anchor bottom for a 'below' callout: the bottom of `belowTarget` (a shared reference) if set, else
  // this step's own spotlight ring. Null until that rect is freshly measured for this step.
  const belowFresh = !!belowRect && belowRectForIdxRef.current === index;
  const belowAnchorBottom =
    step.placement !== "below"
      ? null
      : step.belowTarget
      ? belowFresh
        ? belowRect!.y + belowRect!.height
        : null
      : hasFreshHole
      ? holeBottom
      : null;

  // Placement: ONE consistent spot the user can rely on. The callout sits at a fixed TOP position
  // (the same place as step 1) whenever it wouldn't cover the highlighted element; when the target
  // sits high enough that a top callout would cover it, it drops to a fixed LOW position just above
  // the tab bar, even if that overlaps the BOTTOM of the target. This stops the box from jumping
  // around between steps, and guarantees the title + Back/Next are always fully on-screen.
  const TOP_LIMIT = insets.top + 12;
  const CARD_PAD = 32; // styles.callout vertical padding (16 + 16)
  // BottomBar is 64 + 8 inset, flush at the screen bottom (the home indicator sits within it), so
  // clearing 72 + a small margin keeps Back/Next just above it, do NOT also add insets.bottom
  // (that double-counts the home indicator and left a dead gap below the box).
  const kbActive = kbHeight > 0;
  // THE BUTTON NEVER MOVES (Brian, 2026-11-30): Next/Done is one full-width button in one fixed
  // spot, over the (dimmed, blocked) tab bar, the same on every step of every tour, so someone
  // clicking through never has to find it again. Back lives in the card's top row, so it can come
  // and go without resizing or shifting the button. While typing, the bar rides above the keyboard.
  const NAV_H = 52;
  const navBottom = kbActive ? kbHeight + 8 : Math.max(insets.bottom, 8) + 6;
  const NAV_CLEARANCE = navBottom + NAV_H; // everything else stays above this
  const bottomLimit = H - NAV_CLEARANCE - 12;
  // Floor for a LOW-anchored callout: just above the button bar.
  const lowBottom = NAV_CLEARANCE + 12;
  // A top callout would cover the target if the target starts within the top zone. Fixed estimate
  // (not the measured height) so the TOP/LOW choice is stable and never flips frame-to-frame. A
  // step can force a slot via `placement` (e.g. step 1 forces TOP so it clears the caption below).
  // THE TEXT BOX NEVER MOVES EITHER (Brian, 2026-11-30): every step puts it in the same top slot,
  // at the same height, so the title is always where the eye already is. The one exception is a
  // 'below' step (the rare "pick a username" step), whose box hangs under the field being typed in.
  let calloutPos: any;
  let calloutMaxH: number;
  const centered = false;
  if (step.placement === "below" && belowAnchorBottom != null && !kbActive) {
    const top = Math.min(belowAnchorBottom + (step.belowGap ?? 12), H - lowBottom - 180);
    calloutPos = { top, left: 18, right: 18 };
    calloutMaxH = Math.max(120, H - top - lowBottom - CARD_PAD);
  } else if (step.placement === "below" && kbActive) {
    calloutPos = { bottom: lowBottom, left: 18, right: 18 };
    calloutMaxH = Math.max(120, H - lowBottom - TOP_LIMIT - CARD_PAD);
  } else {
    calloutPos = { top: TOP_LIMIT, left: 18, right: 18 };
    calloutMaxH = Math.max(120, bottomLimit - TOP_LIMIT - CARD_PAD);
  }
  // Where the picture goes: from under the text box down to the button.
  const picTop = TOP_LIMIT + Math.max(calloutH, CALLOUT_MIN_H) + 12;
  const picH = H - NAV_CLEARANCE - 12 - picTop;
  // A demo uses the very same area (a little wider: it is a piece of the app, not a photo of it).
  const demoNode = typeof step.demo === "function" ? step.demo() : step.demo;
  const hasDemo = demoNode != null && demoNode !== false;
  const opaque = !!step.picture || hasDemo; // nothing of the app shows through behind either

  // Block the whole screen unless this interactive step already has a FRESH hole to expose, so touches
  // never fall through during the navigate-then-measure window and the stale ring never takes a tap. A
  // "free interaction" step (interactive + no target) shows only a floating callout and blocks nothing,
  // so the user can use the whole screen underneath (e.g. fill in the options sheet).
  const freeStep = !!step.interactive && !step.target;
  const blockAll = !freeStep && !(step.interactive && hasFreshHole);
  const dimPE = step.interactive && hasFreshHole ? "auto" : "none";
  // A 'below' callout is positioned FROM its anchor, so hide it until that fresh measurement lands
  // (rather than letting it flash at a fallback spot and jump into place). And on ANY target step,
  // hold the callout until the ring is ready so the two appear together instead of the callout
  // popping first and the ring trailing in (the timeout covers never-measuring targets).
  const calloutHidden =
    (step.placement === "below" && belowAnchorBottom == null) ||
    (!!step.target && !hasFreshHole && !revealTimedOut);

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      {blockAll && (
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={() => {}}
          accessible={false}
          importantForAccessibility="no-hide-descendants"
        />
      )}

      {!freeStep &&
        (rect && !opaque ? (
          <>
            <View pointerEvents={dimPE} style={[styles.dim, { left: 0, top: 0, width: W, height: hy }]} />
            <View
              pointerEvents={dimPE}
              style={[styles.dim, { left: 0, top: holeBottom, width: W, height: Math.max(0, H - holeBottom) }]}
            />
            <View pointerEvents={dimPE} style={[styles.dim, { left: 0, top: hy, width: hx, height: hh }]} />
            <View
              pointerEvents={dimPE}
              style={[styles.dim, { left: hx + hw, top: hy, width: Math.max(0, W - (hx + hw)), height: hh }]}
            />
            <View
              pointerEvents="none"
              style={[styles.ring, { left: hx, top: hy, width: hw, height: hh, borderColor: colors.primary }]}
            />
          </>
        ) : (
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: opaque ? "rgba(6,8,14,0.94)" : DIM }]} />
        ))}

      {hasDemo && picH > 56 ? (
        <View key={step.id ?? `demo-${index}`} style={[styles.demoWrap, { top: picTop, height: picH, backgroundColor: colors.bg }]}>{demoNode}</View>
      ) : null}

      {step.picture && !hasDemo && picH > 120 ? (
        <View pointerEvents="none" style={[styles.picWrap, { top: picTop, height: picH }]}>
          <Image source={step.picture} resizeMode="contain" style={styles.pic} accessibilityIgnoresInvertColors />
        </View>
      ) : null}

      {/* Tap-to-advance: the spotlighted element advances the tour (the next step opens it). Sits
          above the blocking layer so taps in the hole reach this instead of the real element. */}
      {step.advanceOnTargetTap && hasFreshHole && (
        <Pressable
          onPress={goNext}
          style={{ position: "absolute", left: hx, top: hy, width: hw, height: hh }}
          accessibilityRole="button"
          accessibilityLabel={`${step.title}. Tap to continue`}
        />
      )}

      {/* Distinct guidance surface: a blue-tinted, elevated card with a primary accent border that
          echoes the spotlight ring, deliberately NOT an app card, so it reads as "the tour talking". */}
      {/* Centered steps: a full-screen flex wrapper centers the card between the status bar and
          the tab bar (no height measurement needed); everything else is absolutely positioned. */}
      <View
        pointerEvents="box-none"
        style={centered ? [StyleSheet.absoluteFill, { justifyContent: "center", paddingTop: TOP_LIMIT, paddingBottom: lowBottom }] : StyleSheet.absoluteFill}
      >
      <View
        pointerEvents={calloutHidden ? "none" : "auto"}
        style={[
          styles.callout,
          { backgroundColor: colors.tourSurface, borderColor: colors.tourBorder },
          centered ? styles.calloutCentered : calloutPos,
          step.placement === "below" ? null : { minHeight: CALLOUT_MIN_H },
          calloutHidden && styles.calloutHidden,
        ]}
        onLayout={(e) => setCalloutH(e.nativeEvent.layout.height)}
        accessibilityViewIsModal
      >
        {/* Capped to the available gap; if the content is ever taller than the gap it scrolls,
            so the eyebrow and Back/Next can never be pushed off-screen. */}
        <ScrollView
          style={{ maxHeight: Math.max(120, calloutMaxH) }}
          bounces={false}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Eyebrow: brand-blue "STEP X OF N" + Skip tour, a small identity cue that this is the tour. */}
          <View style={styles.eyebrowRow}>
            <View style={styles.eyebrow}>
              <Ionicons name="sparkles" size={13} color={colors.primary} />
              <Text style={[styles.eyebrowTxt, { color: colors.primary }]}>{eyebrowText}</Text>
            </View>
            <View style={styles.eyebrowActions}>
              {/* Back lives at the bottom, beside Next. Up here is only the way out: "Later", or
                  "Done" once a step says the tour is finished (dismissDone). */}
              {step.hideDismiss ? null : step.dismissDone ? (
                <Pressable hitSlop={10} onPress={goNext} accessibilityRole="button" accessibilityLabel="Done">
                  <Text style={[styles.skipTxt, { color: colors.primary }]}>Done</Text>
                </Pressable>
              ) : (
                <Pressable hitSlop={10} onPress={skip} accessibilityRole="button" accessibilityLabel={dismissLabel ?? (isReplay ? "Close tour" : "Skip tour")}>
                  <Text style={[styles.skipTxt, { color: colors.subtle }]}>{dismissLabel ?? (isReplay ? "Close" : "Skip tour")}</Text>
                </Pressable>
              )}
            </View>
          </View>

          <Text ref={titleRef} accessibilityRole="header" style={[styles.title, { color: colors.text }, step.titleCenter && { textAlign: "center" }, step.placement === "below" ? null : styles.titleTwoLines]} numberOfLines={2}>
            {step.title}
            {step.titleCheck ? <Text>{"  "}<Ionicons name="checkmark-circle" size={20} color={colors.success} /></Text> : null}
          </Text>

          {typeof step.body === "string" ? (
            <Text style={[styles.body, { color: colors.text }]}>{step.body}</Text>
          ) : (
            step.body
          )}

          {ctaDisabled && step.ctaDisabledNote ? (
            <Text style={[styles.ctaNote, { color: colors.subtle }]}>{step.ctaDisabledNote}</Text>
          ) : null}
        </ScrollView>
      </View>
      </View>

      {/* Back, always in the same spot beside Next (greyed out when there is nowhere to go back
          to, so Next never changes size). */}
      {(() => {
        const backOff = !canBack || !!step.hideBack;
        return (
          <Pressable
            onPress={backOff ? undefined : goBack}
            disabled={backOff}
            style={[styles.backBtn, { bottom: navBottom, height: NAV_H, backgroundColor: colors.tourSurface, borderColor: colors.border }]}
            accessibilityRole="button"
            accessibilityLabel="Back"
            accessibilityState={{ disabled: backOff }}
          >
            {/* Greyed text, solid fill: a see-through button would show the tab bar under it. */}
            <Text style={[styles.btnPrimaryTxt, { color: backOff ? colors.subtle : colors.text }, backOff && { opacity: 0.55 }]}>Back</Text>
          </Pressable>
        );
      })()}
      {/* The main button, always here (see NAV_H above). */}
      {(() => {
        const tonal = step.ctaVariant === "tonal" && !ctaDisabled;
        return (
          <Pressable
            onPress={ctaDisabled ? undefined : goNext}
            disabled={ctaDisabled}
            style={[
              styles.navBtn,
              { bottom: navBottom, height: NAV_H, backgroundColor: ctaDisabled ? colors.border : tonal ? colors.tourSurface : colors.primary },
              tonal && { borderWidth: 1.5, borderColor: colors.primary },
            ]}
            accessibilityRole="button"
            accessibilityState={{ disabled: ctaDisabled }}
            accessibilityHint={ctaDisabled ? (step.ctaDisabledNote ?? "Complete this step to continue") : undefined}
          >
            <Text style={[styles.btnPrimaryTxt, tonal && { color: colors.primary }, ctaDisabled && { color: colors.subtle }]}>
              {step.cta ?? (isLast ? "Done" : "Next")}
            </Text>
          </Pressable>
        );
      })()}
    </View>
  );
}

const styles = StyleSheet.create({
  dim: { position: "absolute", backgroundColor: DIM },
  ring: { position: "absolute", borderWidth: 2, borderRadius: 12 },
  callout: {
    position: "absolute",
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    // Lifted clearly above app cards (which use 0.18/14/8) so it floats as a separate layer.
    shadowColor: "#000",
    shadowOpacity: 0.45,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: 10 },
    elevation: 16,
  },
  eyebrowRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 },
  eyebrow: { flexDirection: "row", alignItems: "center", gap: 5 },
  eyebrowTxt: { fontSize: 11, fontWeight: "800", letterSpacing: 0.8 },
  title: { fontSize: 18, lineHeight: 23, fontWeight: "800", marginBottom: 8 },
  titleTwoLines: { minHeight: 46 },
  picWrap: { position: "absolute", left: 18, right: 18, alignItems: "center", justifyContent: "flex-start" },
  pic: { width: "100%", height: "100%", borderRadius: 18 },
  demoWrap: { position: "absolute", left: 12, right: 12, borderRadius: 18, overflow: "hidden" },
  skipTxt: { fontSize: 14, fontWeight: "700" },
  body: { fontSize: 15, lineHeight: 22 },
  eyebrowActions: { flexDirection: "row", alignItems: "center", gap: 18 },
  backBtn: {
    position: "absolute",
    left: 18,
    width: BACK_W,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    elevation: 16,
  },
  navBtn: {
    position: "absolute",
    left: 18 + BACK_W + 10,
    right: 18,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOpacity: 0.45,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 16,
  },
  calloutHidden: { opacity: 0 },
  calloutCentered: { position: "relative", marginHorizontal: 18 },
  // Why-the-CTA-is-grayed line, under the nav row.
  ctaNote: { fontSize: 12, fontWeight: "600", textAlign: "center", marginTop: 8 },
  btnPrimaryTxt: { color: "#fff", fontSize: 16, fontWeight: "700" },
});
