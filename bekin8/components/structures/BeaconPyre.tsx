// components/structures/BeaconPyre.tsx
// The "The Beacons" skin STRUCTURE: your own MOUNTAIN SIGNAL PYRE, painted. A crib stack of cut
// logs packed with kindling on a dry-stone platform (art/in/beacons-main.png, processed by
// art/build_beacons.py). Two paintings of the same pyre are stacked: the cold moonlit one always,
// and the firelit one fading in over it while lit. The real flame is the Skia fire layer.
// THE PYRE BURNS (Brian, 2026-12-03: "the fire is supposed to be burning the logs, they seem too
// separate"). Three things make the wood part of the fire instead of a stand for it:
//   1. FLAME SEAT: registry origin 0.488 = the kindling bed INSIDE the crib (y=40 of the 350px
//      painting), behind the top front log.
//   2. BeaconPyreFront (below) draws that top front log and the two log ends beside it again,
//      OVER the flame (Home mounts it above the fire layer), so the flame comes up out of the crib.
//   3. The wood itself burns: a second PAINTING of the same pyre on fire from the inside
//      (art/in/beacons-main-burning.png, 2026-12-03) fades in piece by piece, the top left of the
//      crib where it catches, then the top right, then each course going down, so the fire is
//      seen working its way into the pile. Going out, the coals fade lowest last. The older
//      computed glow layers stay only as a faint flicker in the gaps: they must never be turned
//      back up over the painting (double-lit, it reads as a lit panel).
// 180x180 footprint.
import React, { useEffect } from 'react';
import Svg, { Ellipse, G, Image as SvgImage } from 'react-native-svg';
import Animated, {
  useSharedValue,
  useAnimatedProps,
  withTiming,
  withDelay,
  withRepeat,
  withSequence,
  cancelAnimation,
  Easing,
  useReducedMotion,
} from 'react-native-reanimated';
import {
  BEACONS_MAIN,
  BEACONS_MAIN_ASPECT,
  BEACONS_MAIN_LIT,
  BEACONS_MAIN_FRONT,
  BEACONS_MAIN_FRONT_LIT,
  BEACONS_MAIN_GLOW,
  BEACONS_MAIN_BURN,
  BEACONS_MAIN_BURN_FRONT,
} from '../scenes/beaconsArt';

const AnimatedG = Animated.createAnimatedComponent(G);

// The painting inside the 0..100 box: top of the crib at TOP, platform foot at FOOT.
const TOP = 43;
const FOOT = 94;
const PH = FOOT - TOP;
const PW = PH * BEACONS_MAIN_ASPECT;
const PX = 50 - PW / 2;

// The burn, piece by piece (BEACONS_MAIN_BURN order: top left, top right, courses 2, 3, 4).
// ms after lighting that each piece starts to catch, how long it takes, and how long its coals
// take to die when the beacon is put out.
// Fast: the flame is at full height by ~0.4s, and a big fire over rows of cold logs looked wrong
// (Brian, 2026-12-03). The whole pile has caught by about a second, still top first.
// Each piece snaps on quickly and FINISHES before the next starts, so it reads as row, row, row.
// (Long overlapping fades read as the top row and then everything at once.)
// The pace slows going down: quick across the top and into the second row, then a longer beat
// before the third row and a longer one again before the bottom (Brian, 2026-12-03).
const BURN_AT = [30, 190, 340, 880, 3480];
const BURN_IN = [170, 180, 180, 180, 200];
const BURN_OUT = [1800, 1800, 2800, 3800, 4800];
// How much of the computed glow rides on top of the painting, as flicker only.
const GLOW_OVER = 0.3;
// Put out, the LAST EMBERS (the bottom row) do not go dark with the rest: they sink to a dim glow
// and sit there, dying over about seven seconds (Brian, 2026-12-03; five minutes, then ten seconds, were tried first).
const EMBER_LEVEL = 0.42;
const EMBER_MS = 7 * 1000;

/** The staged burn values, shared by the pyre and by its front-log overlay so they stay in step. */
function useBurn(lit: boolean, still: boolean) {
  const b0 = useSharedValue(lit ? 1 : 0);
  const b1 = useSharedValue(lit ? 1 : 0);
  const b2 = useSharedValue(lit ? 1 : 0);
  const b3 = useSharedValue(lit ? 1 : 0);
  const b4 = useSharedValue(lit ? 1 : 0);
  const wasLit = React.useRef(lit);
  useEffect(() => {
    const bs = [b0, b1, b2, b3, b4];
    bs.forEach((b) => cancelAnimation(b));
    const justLit = lit && !wasLit.current;
    wasLit.current = lit;
    bs.forEach((b, i) => {
      if (lit) {
        if (still || !justLit) { b.value = 1; return; }
        // No reset to 0 first: relit over embers that are still glowing, a row comes up from
        // where it is instead of blinking dark.
        b.value = withDelay(BURN_AT[i], withTiming(1, { duration: BURN_IN[i], easing: Easing.out(Easing.quad) }));
      } else if (still) {
        b.value = 0;
      } else if (i === bs.length - 1) {
        b.value = withSequence(
          withTiming(Math.min(b.value, EMBER_LEVEL), { duration: BURN_OUT[i], easing: Easing.in(Easing.quad) }),
          withTiming(0, { duration: EMBER_MS, easing: Easing.in(Easing.quad) })
        );
      } else {
        b.value = withTiming(0, { duration: BURN_OUT[i], easing: Easing.in(Easing.quad) });
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lit, still]);
  useEffect(() => () => { [b0, b1, b2, b3, b4].forEach((b) => cancelAnimation(b)); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return [b0, b1, b2, b3, b4];
}

export default function BeaconPyre({ size = 180, lit = false, focused = true }: { size?: number; lit?: boolean; focused?: boolean }) {
  const reduce = useReducedMotion();
  const warm = useSharedValue(lit ? 1 : 0);
  // The fire in the kindling: bed (top of the crib), then the three gaps going down.
  const g0 = useSharedValue(lit ? 1 : 0);
  const g1 = useSharedValue(lit ? 1 : 0);
  const g2 = useSharedValue(lit ? 1 : 0);
  const g3 = useSharedValue(lit ? 1 : 0);
  const flick = useSharedValue(1);
  const wasLit = React.useRef(lit);

  useEffect(() => {
    // Blur acts like reduced motion: skip the crossfade and pin static values while covered.
    const still = reduce || !focused;
    cancelAnimation(warm);
    if (lit) {
      warm.value = still ? 1 : withTiming(1, { duration: 620, easing: Easing.out(Easing.quad) });
    } else {
      warm.value = still ? 0 : withTiming(0, { duration: 420 });
    }
    const glows = [g0, g1, g2, g3];
    glows.forEach((g) => cancelAnimation(g));
    cancelAnimation(flick);
    const justLit = lit && !wasLit.current;
    wasLit.current = lit;
    if (lit) {
      // Catches at the top with the flame, then burns down a course at a time.
      const at = [190, 340, 880, 3480];
      glows.forEach((g, i) => {
        if (still || !justLit) { g.value = 1; return; }
        g.value = 0;
        g.value = withDelay(at[i], withTiming(1, { duration: 200, easing: Easing.out(Easing.quad) }));
      });
      flick.value = still
        ? 1
        : withRepeat(
            withSequence(
              withTiming(0.8, { duration: 230 }), withTiming(1, { duration: 170 }), withTiming(0.88, { duration: 310 }),
              withTiming(0.97, { duration: 140 }), withTiming(0.74, { duration: 260 }), withTiming(1, { duration: 210 })
            ),
            -1
          );
    } else {
      // The flame goes first; the coals in the pile fade after it, lowest last.
      glows.forEach((g, i) => { g.value = still ? 0 : withTiming(0, { duration: 1800 + i * 1000, easing: Easing.in(Easing.quad) }); });
      flick.value = 1;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lit, reduce, focused]);

  useEffect(() => () => { [warm, g0, g1, g2, g3, flick].forEach((v) => cancelAnimation(v)); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const warmProps = useAnimatedProps(() => ({ opacity: warm.value }));
  const p0 = useAnimatedProps(() => ({ opacity: g0.value * flick.value * GLOW_OVER }));
  const p1 = useAnimatedProps(() => ({ opacity: g1.value * (0.55 + 0.45 * flick.value) * GLOW_OVER }));
  const p2 = useAnimatedProps(() => ({ opacity: g2.value * (1.45 - 0.45 * flick.value) * 0.9 * GLOW_OVER }));
  const p3 = useAnimatedProps(() => ({ opacity: g3.value * (0.6 + 0.4 * flick.value) * 0.85 * GLOW_OVER }));
  const glowProps = [p0, p1, p2, p3];
  const burn = useBurn(lit, reduce || !focused);
  const q0 = useAnimatedProps(() => ({ opacity: burn[0].value }));
  const q1 = useAnimatedProps(() => ({ opacity: burn[1].value }));
  const q2 = useAnimatedProps(() => ({ opacity: burn[2].value }));
  const q3 = useAnimatedProps(() => ({ opacity: burn[3].value }));
  const q4 = useAnimatedProps(() => ({ opacity: burn[4].value }));
  const burnProps = [q0, q1, q2, q3, q4];

  return (
    <Svg width={size} height={size} viewBox="0 0 100 100">
      {/* contact shadow on the rock */}
      <Ellipse cx="50" cy={FOOT - 0.5} rx={PW * 0.52} ry="3" fill="#03060C" opacity={0.55} />
      <SvgImage x={PX} y={TOP} width={PW} height={PH} href={BEACONS_MAIN} preserveAspectRatio="none" />
      <AnimatedG animatedProps={warmProps}>
        <SvgImage x={PX} y={TOP} width={PW} height={PH} href={BEACONS_MAIN_LIT} preserveAspectRatio="none" />
      </AnimatedG>
      {BEACONS_MAIN_BURN.map((src, i) => (
        <AnimatedG key={`b${i}`} animatedProps={burnProps[i]}>
          <SvgImage x={PX} y={TOP} width={PW} height={PH} href={src} preserveAspectRatio="none" />
        </AnimatedG>
      ))}
      {BEACONS_MAIN_GLOW.map((src, i) => (
        <AnimatedG key={i} animatedProps={glowProps[i]}>
          <SvgImage x={PX} y={TOP} width={PW} height={PH} href={src} preserveAspectRatio="none" />
        </AnimatedG>
      ))}
    </Svg>
  );
}

/**
 * The top front log and the log ends beside it, drawn again OVER the fire layer, exactly on top of
 * the same pixels in BeaconPyre. Unlit it changes nothing (identical pixels); lit, it is what puts
 * the flame inside the crib. Mount it above the flame, in a box placed where the structure's is.
 */
export function BeaconPyreFront({ size = 180, lit = false, focused = true }: { size?: number; lit?: boolean; focused?: boolean }) {
  const reduce = useReducedMotion();
  const warm = useSharedValue(lit ? 1 : 0);
  useEffect(() => {
    const still = reduce || !focused;
    cancelAnimation(warm);
    warm.value = lit
      ? (still ? 1 : withTiming(1, { duration: 620, easing: Easing.out(Easing.quad) }))
      : (still ? 0 : withTiming(0, { duration: 420 }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lit, reduce, focused]);
  useEffect(() => () => { cancelAnimation(warm); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const warmProps = useAnimatedProps(() => ({ opacity: warm.value }));
  // The same burn pieces as the pyre under it, on the same clock, so the log matches what it covers.
  const burn = useBurn(lit, reduce || !focused);
  const q0 = useAnimatedProps(() => ({ opacity: burn[0].value }));
  const q1 = useAnimatedProps(() => ({ opacity: burn[1].value }));
  const burnProps = [q0, q1];
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100" pointerEvents="none">
      <SvgImage x={PX} y={TOP} width={PW} height={PH} href={BEACONS_MAIN_FRONT} preserveAspectRatio="none" />
      <AnimatedG animatedProps={warmProps}>
        <SvgImage x={PX} y={TOP} width={PW} height={PH} href={BEACONS_MAIN_FRONT_LIT} preserveAspectRatio="none" />
      </AnimatedG>
      {BEACONS_MAIN_BURN_FRONT.map((src, i) => (
        <AnimatedG key={i} animatedProps={burnProps[i]}>
          <SvgImage x={PX} y={TOP} width={PW} height={PH} href={src} preserveAspectRatio="none" />
        </AnimatedG>
      ))}
    </Svg>
  );
}
