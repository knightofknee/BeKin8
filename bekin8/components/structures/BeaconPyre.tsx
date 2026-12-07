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
// THE WHOLE PILE CATCHES WITH THE FLAME (Brian, 2026-12-04). Rows that waited their turn left the
// first moment as a full fire over one red row and cold logs under it: "like the fire is sitting
// on a bar in space". So nothing starts late. Every row is already showing a glow within the first
// fifth of a second (CATCH_FIRST, less the lower it is), and then fades up the rest of the way,
// slower going down (CATCH_REST). Top first is carried by how bright and how fast, never by a
// row sitting dark. Do not bring back per-row start delays.
const CATCH_KICK_MS = 200;
// The second row comes up as hot and as fast as the top (Brian, 2026-12-04: with the top row
// alone at full heat it still drew "a defined line" under the flame), and the third is not far behind.
const CATCH_FIRST = [0.75, 0.72, 0.8, 0.6, 0.38];
const CATCH_REST = [300, 380, 320, 1100, 2400];
// The kindling-gap glow follows the same rows (bed, then the three gaps going down).
const GLOW_FIRST = [0.7, 0.8, 0.6, 0.38];
const GLOW_REST = [380, 320, 1100, 2400];
const catchUp = (first: number, rest: number) => {
  'worklet';
  return withSequence(
    withTiming(first, { duration: CATCH_KICK_MS, easing: Easing.out(Easing.quad) }),
    withTiming(1, { duration: rest, easing: Easing.inOut(Easing.sin) })
  );
};
// How long each row's coals take to die when the beacon is put out.
const BURN_OUT = [1800, 1800, 2800, 3800, 4800];
// How much of the computed glow rides on top of the painting, as flicker only.
const GLOW_OVER = 0.3;
// Put out, the LAST EMBERS (the bottom row) do not go dark with the rest: they sink to a dim glow
// and sit there, dying over about three seconds (Brian, 2026-12-04: cut 4s off the seven it had; five minutes, then ten seconds, were tried before that).
const EMBER_LEVEL = 0.42;
// How solid the top front log is over the flame while lit (1 = the flame is fully behind it).
const FRONT_SOLID = 0.5;
const EMBER_MS = 3 * 1000;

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
        b.value = catchUp(Math.max(b.value, CATCH_FIRST[i]), CATCH_REST[i]);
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
      // Catches with the flame, all the way down at once, brightest and quickest at the top.
      glows.forEach((g, i) => {
        if (still || !justLit) { g.value = 1; return; }
        g.value = 0;
        g.value = catchUp(GLOW_FIRST[i], GLOW_REST[i]);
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
  // Lit, the log is only partly there, so the fire shows over it and licks across it (Brian,
  // 2026-12-04: a solid log made "the flame sitting on top of the dark line of the logs"). It
  // wavers, so the flame seems to move over the wood. Unlit it is fully solid, and identical to
  // the pixels under it, so nothing changes.
  const solid = useSharedValue(lit ? FRONT_SOLID : 1);
  useEffect(() => {
    const still = reduce || !focused;
    cancelAnimation(solid);
    if (!lit) { solid.value = still ? 1 : withTiming(1, { duration: 700 }); return; }
    if (still) { solid.value = FRONT_SOLID; return; }
    solid.value = withSequence(
      withTiming(FRONT_SOLID, { duration: 260, easing: Easing.out(Easing.quad) }),
      withRepeat(
        withSequence(
          withTiming(FRONT_SOLID - 0.14, { duration: 340 }), withTiming(FRONT_SOLID + 0.1, { duration: 280 }),
          withTiming(FRONT_SOLID - 0.06, { duration: 420 }), withTiming(FRONT_SOLID + 0.14, { duration: 310 }),
          withTiming(FRONT_SOLID, { duration: 250 })
        ),
        -1
      )
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lit, reduce, focused]);
  useEffect(() => () => { cancelAnimation(warm); cancelAnimation(solid); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const warmProps = useAnimatedProps(() => ({ opacity: warm.value }));
  const solidProps = useAnimatedProps(() => ({ opacity: solid.value }));
  // The same burn pieces as the pyre under it, on the same clock, so the log matches what it covers.
  const burn = useBurn(lit, reduce || !focused);
  const q0 = useAnimatedProps(() => ({ opacity: burn[0].value }));
  const q1 = useAnimatedProps(() => ({ opacity: burn[1].value }));
  const burnProps = [q0, q1];
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100" pointerEvents="none">
      <AnimatedG animatedProps={solidProps}>
      <SvgImage x={PX} y={TOP} width={PW} height={PH} href={BEACONS_MAIN_FRONT} preserveAspectRatio="none" />
      <AnimatedG animatedProps={warmProps}>
        <SvgImage x={PX} y={TOP} width={PW} height={PH} href={BEACONS_MAIN_FRONT_LIT} preserveAspectRatio="none" />
      </AnimatedG>
      {BEACONS_MAIN_BURN_FRONT.map((src, i) => (
        <AnimatedG key={i} animatedProps={burnProps[i]}>
          <SvgImage x={PX} y={TOP} width={PW} height={PH} href={src} preserveAspectRatio="none" />
        </AnimatedG>
      ))}
      </AnimatedG>
    </Svg>
  );
}
