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
//   3. The kindling between the courses glows from within, the top first and then each gap going
//      down, so the fire is seen working its way into the pile. It flickers, and lingers a
//      moment as embers after the flame is out.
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
} from '../scenes/beaconsArt';

const AnimatedG = Animated.createAnimatedComponent(G);

// The painting inside the 0..100 box: top of the crib at TOP, platform foot at FOOT.
const TOP = 43;
const FOOT = 94;
const PH = FOOT - TOP;
const PW = PH * BEACONS_MAIN_ASPECT;
const PX = 50 - PW / 2;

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
      const at = [250, 1100, 2100, 3300];
      glows.forEach((g, i) => {
        if (still || !justLit) { g.value = 1; return; }
        g.value = 0;
        g.value = withDelay(at[i], withTiming(1, { duration: 1100, easing: Easing.out(Easing.quad) }));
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
      glows.forEach((g, i) => { g.value = still ? 0 : withTiming(0, { duration: 900 + i * 500, easing: Easing.in(Easing.quad) }); });
      flick.value = 1;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lit, reduce, focused]);

  useEffect(() => () => { [warm, g0, g1, g2, g3, flick].forEach((v) => cancelAnimation(v)); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const warmProps = useAnimatedProps(() => ({ opacity: warm.value }));
  const p0 = useAnimatedProps(() => ({ opacity: g0.value * flick.value }));
  const p1 = useAnimatedProps(() => ({ opacity: g1.value * (0.55 + 0.45 * flick.value) }));
  const p2 = useAnimatedProps(() => ({ opacity: g2.value * (1.45 - 0.45 * flick.value) * 0.9 }));
  const p3 = useAnimatedProps(() => ({ opacity: g3.value * (0.6 + 0.4 * flick.value) * 0.85 }));
  const glowProps = [p0, p1, p2, p3];

  return (
    <Svg width={size} height={size} viewBox="0 0 100 100">
      {/* contact shadow on the rock */}
      <Ellipse cx="50" cy={FOOT - 0.5} rx={PW * 0.52} ry="3" fill="#03060C" opacity={0.55} />
      <SvgImage x={PX} y={TOP} width={PW} height={PH} href={BEACONS_MAIN} preserveAspectRatio="none" />
      <AnimatedG animatedProps={warmProps}>
        <SvgImage x={PX} y={TOP} width={PW} height={PH} href={BEACONS_MAIN_LIT} preserveAspectRatio="none" />
      </AnimatedG>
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
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100" pointerEvents="none">
      <SvgImage x={PX} y={TOP} width={PW} height={PH} href={BEACONS_MAIN_FRONT} preserveAspectRatio="none" />
      <AnimatedG animatedProps={warmProps}>
        <SvgImage x={PX} y={TOP} width={PW} height={PH} href={BEACONS_MAIN_FRONT_LIT} preserveAspectRatio="none" />
      </AnimatedG>
    </Svg>
  );
}
