// components/scenes/LibraryScene.tsx
// THE LIBRARY backdrop (behind all tiles): a painted reading room at night (`art`), seen from a
// seat at one of its tables. The green desk lamp standing on our table is the structure
// (PaintedSprite, with its own painted lit state): there is no flame on this skin. Drawn here: the
// painting, the pool of lamplight on our table when lit, and the ANSWER: a couple of seconds after
// yours comes on, the lamps on the other tables switch on one by one, like a study group showing
// up. All dark again when you switch yours off.
import React, { useEffect } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import Svg, { Defs, LinearGradient, RadialGradient, Stop, Rect, Ellipse, G } from 'react-native-svg';
import Animated, {
  useSharedValue,
  useAnimatedProps,
  withDelay,
  withTiming,
  cancelAnimation,
  useReducedMotion,
} from 'react-native-reanimated';
import type { BeaconSkin } from '../../lib/beaconSkins';
import type { PaintedArt } from './paintedArt';
import { PaintedBackdrop, paintedLayout, paintedPoint } from './PaintedBackdrop';

const AnimatedG = Animated.createAnimatedComponent(G);

/** The first of the other lamps comes on this long after yours, the rest this far apart. */
const FIRST_MS = 2200;
const EACH_MS = 750;
/** Left to right on the painting (art.extra.lamp0..6): the order they switch on, nearest table
 *  first, then scattered so it reads as people arriving and not a row of dominoes. */
const ORDER = [3, 1, 5, 2, 0, 6, 4];
const SHADE = '#3CE66A';

export type LibrarySceneProps = {
  art: PaintedArt;
  skin: BeaconSkin;
  active: boolean;
  focused?: boolean;
  anchorX?: number;
  anchorY?: number;
  measured?: boolean;
};

/** One lamp on another table: its shade glowing green and the warm pool it throws on its table.
 *  `r` = half the shade's width on screen, `drop` = shade to tabletop. */
function OtherLamp({ x, y, r, drop, active, delay, still }: { x: number; y: number; r: number; drop: number; active: boolean; delay: number; still: boolean }) {
  const on = useSharedValue(active ? 1 : 0);
  useEffect(() => {
    cancelAnimation(on);
    if (still) on.value = active ? 1 : 0;
    else if (active) on.value = withDelay(delay, withTiming(1, { duration: 260 }));
    else on.value = withTiming(0, { duration: 500 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, still]);
  useEffect(() => () => { cancelAnimation(on); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const props = useAnimatedProps(() => ({ opacity: on.value }));
  return (
    <AnimatedG animatedProps={props}>
      <Ellipse cx={x} cy={y + drop} rx={r * 2.6} ry={r * 0.7} fill="url(#lbPool)" />
      <Ellipse cx={x} cy={y + r * 0.2} rx={r * 2.4} ry={r * 1.7} fill="url(#lbHalo)" />
      <Ellipse cx={x} cy={y} rx={r} ry={r * 0.42} fill="url(#lbShade)" />
      <Ellipse cx={x} cy={y + r * 0.36} rx={r * 0.7} ry={r * 0.12} fill="#FFF3C4" opacity={0.85} />
    </AnimatedG>
  );
}

export default function LibraryScene({ art, skin, active, focused = true, anchorX, anchorY, measured = false }: LibrarySceneProps) {
  const { width: W, height: H } = useWindowDimensions();
  const reduce = useReducedMotion();
  const still = !!reduce || !focused;
  const L = paintedLayout(art, skin, W, H, anchorX, anchorY, measured);

  // Our own lamplight. Starts at the current state so mounting into a lit beacon shows it steady.
  const lit = useSharedValue(active ? 1 : 0);
  useEffect(() => {
    cancelAnimation(lit);
    if (still) lit.value = active ? 1 : 0;
    else lit.value = withTiming(active ? 1 : 0, { duration: active ? 320 : 420 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, still]);
  useEffect(() => () => { cancelAnimation(lit); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const litProps = useAnimatedProps(() => ({ opacity: lit.value }));

  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: art.floor }]}>
      <Svg pointerEvents="none" style={styles.fill} width={W} height={H}>
        <Defs>
          <RadialGradient id="lbPool" cx="50%" cy="50%" r="50%">
            <Stop offset="0%" stopColor="#FFE2A0" stopOpacity={0.5} />
            <Stop offset="55%" stopColor="#F2B24A" stopOpacity={0.16} />
            <Stop offset="100%" stopColor="#F2B24A" stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="lbHalo" cx="50%" cy="50%" r="50%">
            <Stop offset="0%" stopColor={SHADE} stopOpacity={0.3} />
            <Stop offset="100%" stopColor={SHADE} stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="lbShade" cx="50%" cy="70%" r="60%">
            <Stop offset="0%" stopColor="#B8FF9A" stopOpacity={0.85} />
            <Stop offset="70%" stopColor={SHADE} stopOpacity={0.62} />
            <Stop offset="100%" stopColor="#1FA84A" stopOpacity={0.3} />
          </RadialGradient>
          <RadialGradient id="lbOurs" cx="50%" cy="50%" r="50%">
            <Stop offset="0%" stopColor="#FFE7AE" stopOpacity={0.55} />
            <Stop offset="45%" stopColor="#F2B24A" stopOpacity={0.2} />
            <Stop offset="100%" stopColor="#F2B24A" stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="lbRoom" cx="50%" cy="50%" r="50%">
            <Stop offset="0%" stopColor="#FFD79A" stopOpacity={0.12} />
            <Stop offset="100%" stopColor="#FFD79A" stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <PaintedBackdrop art={art} layout={L} W={W} H={H} />
        {ORDER.map((i, k) => {
          const p = art.extra[`lamp${i}`];
          if (!p) return null;
          const at = paintedPoint(L, p);
          // the two lamps on the middle table are nearer, so larger
          const near = p.u > 0.35 && p.u < 0.65;
          return (
            <OtherLamp
              key={i}
              x={at.x}
              y={at.y}
              r={L.imgW * (near ? 0.035 : 0.022)}
              drop={L.imgH * (near ? 0.041 : 0.026)}
              active={active}
              delay={FIRST_MS + k * EACH_MS}
              still={still}
            />
          );
        })}
        {/* our lamp: light on the tabletop under it, and a little warmth in the room around */}
        <AnimatedG animatedProps={litProps}>
          <Ellipse cx={L.ax} cy={L.footY - 80} rx={W * 0.7} ry={230} fill="url(#lbRoom)" />
          <Ellipse cx={L.ax} cy={L.footY - 6} rx={W * 0.56} ry={74} fill="url(#lbOurs)" />
        </AnimatedG>
      </Svg>

      {/* Legibility scrim: darken top (status/tiles) and bottom (buttons), middle stays clear. */}
      <Svg pointerEvents="none" style={styles.fill} width={W} height={H}>
        <Defs>
          <LinearGradient id="lbScrim" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor="#000" stopOpacity={0.3} />
            <Stop offset="22%" stopColor="#000" stopOpacity={0} />
            <Stop offset="80%" stopColor="#000" stopOpacity={0} />
            <Stop offset="100%" stopColor="#000" stopOpacity={0.5} />
          </LinearGradient>
        </Defs>
        <Rect x={0} y={0} width={W} height={H} fill="url(#lbScrim)" />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { position: 'absolute', top: 0, left: 0 },
});
