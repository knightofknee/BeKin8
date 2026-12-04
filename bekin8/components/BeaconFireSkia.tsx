// components/BeaconFireSkia.tsx
// GPU beacon FIRE (Skia RuntimeEffect), replaces the SVG ogee flame with a single skin-driven SkSL
// shader that draws, in one pass: a warm flickering GLOW halo, a domain-warped volumetric FLAME body
// (skin-colored, height-ramped by the ignition progress), rising EMBER glints, and an ignition BLOOM
// flash. Shake is folded into the origin uniform so the whole fire jolts. Drop-in for BeaconFire
// (same props); the SVG BeaconFire is kept as a fallback (toggle USE_SKIA_FIRE in home). NATIVE (Skia).
import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { Canvas, Fill, Shader } from '@shopify/react-native-skia';
import {
  useSharedValue,
  useDerivedValue,
  withTiming,
  withSpring,
  withSequence,
  withDelay,
  cancelAnimation,
  useReducedMotion,
  Easing,
} from 'react-native-reanimated';
import type { BeaconSkin } from '../lib/beaconSkins';
import { makeShaderEffect } from '../lib/makeShaderEffect';
import { useGatedClock } from '../lib/useGatedClock';

// #RRGGBB -> [r,g,b] in 0..1 (shader uniforms). Falls back to mid-grey on a bad value.
export function rgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!m) return [0.5, 0.5, 0.5];
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

const FIRE_SKSL = `
uniform float u_time;       // seconds
uniform float u_progress;   // 0..1 flame height ramp (ignition + lit)
uniform float u_spread;     // 0..1 how far the fire has run across the wood since it caught (1 = all of it)
uniform float u_catch;      // where on the wood it catches, in base half-widths (-1 left edge .. 1 right)
uniform float u_ignite;     // 0..1 decaying flash pulse on lighting
uniform float u_shock;      // 0..1 expanding shockwave ring progress (0 = off)
uniform float u_intensity;  // overall brightness
uniform vec2  u_origin;     // flame base (px), shake folded in
uniform float u_scale;      // flame height (px)
uniform float u_width;      // half-width as a fraction of flame height (skin flameShape.width)
uniform float u_turb;       // sway/turbulence multiplier (skin flameShape.turb)
uniform float u_speed;      // vertical noise scroll speed (skin flameShape.speed)
uniform float u_tip;        // width left at the tip: ~0.2 a pointed tongue, ~0.45 a bulky column
uniform float u_tongues;    // 0..1 how deeply the top edge breaks into separate tips
uniform float u_tcount;     // how many tips across the flame (1 = one mass)
uniform float u_licks;      // 0..1 flames that tear off above the body
uniform float u_embers;     // rising ember glints (0..8)
uniform float u_bloom;      // strength of the catch-light on ignition (0 = none)
uniform float u_lean;       // sideways lean, as a fraction of height (wind)
uniform vec3  u_col0;       // hot core
uniform vec3  u_col1;       // mid
uniform vec3  u_col2;       // cool tip
uniform vec3  u_glow;       // halo color

float hash(vec2 p){ p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
float vnoise(vec2 p){
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash(i); float b = hash(i + vec2(1.0, 0.0)); float c = hash(i + vec2(0.0, 1.0)); float d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm(vec2 p){ float v = 0.0; float amp = 0.5; for (int i = 0; i < 5; i++){ v += amp * vnoise(p); p *= 2.02; amp *= 0.5; } return v; }

half4 main(vec2 fragCoord){
  vec2 d = fragCoord - u_origin;
  // A fire is LIT SOMEWHERE and spreads: it does not inflate from a point. The base is the wood's
  // full width from the first frame; the fire front runs out from u_catch along the wood line, and
  // each column climbs after the front reaches it. So early on there is a small flame low on one
  // side, then it runs across and the whole thing grows. (The old flame was one shape scaled up
  // from zero, width and height together: a tiny complete fire swelling out of nowhere.)
  float fhAll = max(u_scale * u_progress, 1.0);          // whole-fire height: glow, embers, shock
  float fhFull = max(u_scale * max(u_progress, 1.0), 1.0);
  float halfW = fhFull * u_width;
  float xn = (d.x - u_lean * max(-d.y, 0.0)) / halfW;
  float reach = (u_spread * 3.9 - abs(xn - u_catch)) / 2.4;  // <0 the front has not got here yet
  float rel = u_spread >= 0.999 ? 1.0 : smoothstep(0.0, 1.0, reach);
  float fh = max(u_scale * u_progress * rel, 1.0);       // THIS column's height
  float yn = -d.y / fh;                 // 0 at base, 1 near tip (up)
  float ynN = -d.y / fhFull;            // same, against the full fire (noise must not stretch as it grows)
  float grown = smoothstep(0.0, 1.0, u_spread);

  vec3 prem = vec3(0.0);                // additive premultiplied emission
  float a = 0.0;

  // ---- warm GLOW halo (flickers) + ignition bloom pulse ----
  // The glow starts small over the spot that caught and moves to the middle as the fire fills in.
  float gx = u_catch * halfW * (1.0 - smoothstep(0.15, 0.85, u_spread));
  float fhg = max(fhAll * (0.28 + 0.72 * grown), 1.0);
  float gd = length(vec2(d.x - gx, d.y * 1.25)) / (fhg * 0.9);
  float gflick = 0.82 + 0.18 * vnoise(vec2(u_time * 1.6, 2.0));
  float gcov = (1.0 - smoothstep(0.0, 1.0, gd)) * 0.42 * u_progress * (0.35 + 0.65 * grown) * gflick;
  gcov += u_ignite * (1.0 - smoothstep(0.0, 1.5, gd)) * 0.7 * u_bloom;  // the catch-light, on the spot that caught
  prem += u_glow * gcov; a += gcov;

  // ---- FLAME body (domain-warped, skin-colored): WIDE at the wood line, tapering steadily to the
  //      tip. A real fire engulfs the top of its fuel; the old profile pinched the base to nothing
  //      and every skin read as a tiny-bottomed teardrop perched on the wood. ----
  if (yn > -0.08 && yn < 1.7) {
    vec2 p = vec2(xn * 1.6, ynN * 3.0 - u_time * u_speed);
    float n = fbm(p + fbm(p * 0.6));
    float sway = (n - 0.5) * (0.10 + yn * 0.9) * u_turb;  // little sway at the base, grows upward
    // TONGUES: the top edge breaks into u_tcount tips, each rising and falling on its own, so a
    // skin's fire has a silhouette of its own (one calm column, three dancing tongues, ...).
    float tph = xn * u_tcount * 1.5708 + (vnoise(vec2(u_time * 0.8, 3.1)) - 0.5) * 3.0;
    float tw = 0.5 + 0.5 * sin(tph * 2.0 + vnoise(vec2(xn * 1.3 + 9.0, u_time * 1.6)) * 3.0);
    float top = 1.0 - u_tongues * 0.55 * tw * smoothstep(0.12, 0.6, yn);
    float yt = yn / max(top, 0.35);                  // height measured against this column's own tip
    // The bottom FADES into the wood at full width. It used to narrow to nothing just under the
    // seat, which drew the bright core as a downward triangle sitting on the logs.
    float seatFade = smoothstep(-0.11, 0.05, ynN);   // soft: it sinks into the fuel, no hard line
    float fall = 1.0 - smoothstep(0.10, 1.02, yt);   // steady taper to the tip
    float width = u_tip + (1.0 - u_tip) * fall;
    float dist = abs(xn + sway) / width;
    float body = (1.0 - smoothstep(0.5, 1.0, dist))
               * (1.0 - smoothstep(0.9, 1.32, yt))
               * smoothstep(0.2, 0.65, n + (1.0 - dist) * 0.5);
    // LICKS: flame that tears off the top and climbs on its own before it burns out.
    if (u_licks > 0.001) {
      float ln = fbm(vec2(xn * 2.4 + 5.0, yn * 2.2 - u_time * u_speed * 1.25));
      float lick = smoothstep(0.54, 0.68, ln)
                 * smoothstep(0.7, 0.95, yn) * (1.0 - smoothstep(1.15, 1.65, yn))
                 * (1.0 - smoothstep(0.15, 0.85, abs(xn + sway)));
      body = max(body, lick * u_licks);
    }
    body = clamp(body, 0.0, 1.0);
    vec3 fcol = mix(u_col0, u_col1, smoothstep(0.0, 0.4, yt));
    fcol = mix(fcol, u_col2, smoothstep(0.38, 0.95, yt));
    fcol += (1.0 - smoothstep(0.0, 0.55, dist)) * (1.0 - smoothstep(0.0, 0.45, yn)) * 0.6;
    float fcov = body * seatFade * u_intensity;
    prem += fcol * fcov; a += fcov;

    // molten FIRE BED hugging the wood line so the fuel's top reads engulfed, not perched on.
    // Kept within the body's base width: the bed must never read wider than the wood.
    float bedY = 1.0 - smoothstep(0.02, 0.14, abs(ynN - 0.03));
    float bedX = 1.0 - smoothstep(0.70, 1.0, abs(xn));
    float bedOn = u_spread >= 0.999 ? 1.0 : smoothstep(0.0, 0.3, reach);  // only where it has caught
    float bed = bedY * bedX * bedOn * u_progress * u_intensity;
    prem += mix(u_col0, u_col1, 0.35) * bed * 0.55; a += bed * 0.4;
  }

  // ---- ignition SHOCKWAVE: a thin ring racing outward from the base, fading as it grows ----
  if (u_shock > 0.001 && u_shock < 0.999) {
    float rr = mix(14.0, fhAll * 2.1, u_shock);
    float rw = 7.0 + u_shock * 22.0;
    float rd = length(vec2(d.x, d.y * 1.15)) - rr;
    float ring = exp(-(rd * rd) / (2.0 * rw * rw)) * (1.0 - u_shock);
    prem += u_glow * ring * 0.85; a += ring * 0.6;
  }

  // ---- rising EMBER glints ----
  for (int i = 0; i < 8; i++){
    float fi = float(i);
    float on = step(fi + 0.5, u_embers);
    float sp = 0.35 + hash(vec2(fi, 1.7)) * 0.4;
    float ph = fract(u_time * sp + hash(vec2(fi, 4.2)));
    float ex = (hash(vec2(fi, 7.3)) - 0.5) * fhAll * 0.7 * (0.2 + ph);
    float ey = -fhAll * (0.55 + ph * 1.1);
    float ed = length(fragCoord - (u_origin + vec2(ex, ey)));
    float e = exp(-ed * ed / (7.0 + ph * 12.0)) * (1.0 - ph) * u_progress * smoothstep(0.5, 1.0, u_spread) * on;
    prem += u_col1 * e * 1.5; a += e;
  }

  a = clamp(a, 0.0, 1.0);
  return half4(clamp(prem, 0.0, 2.0), a);
}
`;

const effect = makeShaderEffect(FIRE_SKSL, 'BeaconFireSkia');

/** A fire's CHARACTER: the shader inputs that make one fire look unlike another. Skins set these in
 *  flameShape; The Beacons' chain gives each distant pile its own (scenes/BeaconsScene). */
export type FlameLook = {
  width: number; turb: number; speed: number;
  tip?: number; tongues?: number; tcount?: number; licks?: number; embers?: number; bloom?: number; lean?: number;
};
/** The look as shader uniforms (worklet-safe plain numbers), with the calm single column as default. */
export function lookUniforms(l: FlameLook) {
  return {
    u_width: l.width,
    u_turb: l.turb,
    u_speed: l.speed,
    u_tip: l.tip ?? 0.3,
    u_tongues: l.tongues ?? 0,
    u_tcount: l.tcount ?? 1,
    u_licks: l.licks ?? 0,
    u_embers: l.embers ?? 5,
    u_bloom: l.bloom ?? 0.45,
    u_lean: l.lean ?? 0,
  };
}
/** The same fire, for scenes that burn it elsewhere at another size (The Beacons' chain). */
export const fireEffect = effect;

export type BeaconFireProps = {
  skin: BeaconSkin;
  active: boolean;
  anchorX: number;
  anchorY: number;
  measured: boolean;
  focused?: boolean;
};

export default function BeaconFireSkia({ skin, active, anchorX, anchorY, measured, focused = true }: BeaconFireProps) {
  const { width: W, height: H } = useWindowDimensions();
  const reduce = useReducedMotion();

  const col0 = rgb(skin.core[0]);
  const col1 = rgb(skin.mid[0]);
  const col2 = rgb(skin.outer[1]);
  const glow = rgb(skin.glow.center);
  const uScale = 170 * skin.flameScale;
  const look = lookUniforms(skin.flameShape);

  const progress = useSharedValue(active ? 1 : 0);
  // How far the fire has run across the wood (see the shader). 1 whenever it is not being lit.
  const spread = useSharedValue(1);
  const ignite = useSharedValue(0);
  const shock = useSharedValue(0);
  const shakeX = useSharedValue(0);
  const shakeY = useSharedValue(0);
  const firstRun = useRef(true);
  const prevActiveRef = useRef(active);
  const [visible, setVisible] = useState(active);

  // Shared gated clock (reliable across cold/skin mounts; registered + paused when unlit).
  const { clock } = useGatedClock(active && !reduce && focused);

  // Mount the fire only while lit (+ fade tail) so unlit renders nothing.
  useEffect(() => {
    if (active) {
      setVisible(true);
      return;
    }
    const t = setTimeout(() => setVisible(false), 800);
    return () => clearTimeout(t);
  }, [active]);

  // Ignition: spring the flame up, fire a bloom pulse + (skin-gated) shake on a real false→true light.
  useEffect(() => {
    const first = firstRun.current;
    firstRun.current = false;
    const wasActive = prevActiveRef.current;
    prevActiveRef.current = active;
    const justLit = active && !wasActive && !first;

    if (reduce) {
      progress.value = active ? 1 : 0;
      spread.value = 1;
      ignite.value = 0;
      return;
    }
    if (active) {
      if (first) {
        progress.value = 1; // cold mount into an already-lit beacon
      } else if (justLit) {
        // Some skins stage a structure one-shot first (the bonfire's thrown torch): delayMs holds
        // the whole ignition payload (spring, bloom, shock, shake) until that impact frame.
        const wait = skin.ignition.delayMs ?? 0;
        const staged = <T,>(anim: T): T => (wait > 0 ? (withDelay(wait, anim as any) as T) : anim);
        // The flame GROWS out of the wood in ONE continuous motion: no pop bigger than its size
        // (the old low-damped spring) and no pause at a small flame before the real one (tried
        // 2026-11-30, read as two fires). Skins differ in pace and curve only:
        //   swell   the calm near-critical spring The Beacons has always had (the one Brian likes)
        //   kindle  a touch slower off the mark, then a steady climb (Campfire)
        //   roar    quick and hungry (Old Guard's basket)
        //   smolder the slowest build (Smoke Signal)
        const style = skin.ignition.style ?? 'swell';
        progress.value = 0;
        // It catches low on one side, runs across the wood, and climbs as it goes. The pace of
        // that run is the pace of the ignition; a detonation (shockwave skins) takes the whole
        // pile at once.
        cancelAnimation(spread);
        if (skin.ignition.shockwave) {
          spread.value = 1;
        } else {
          const runMs = style === 'kindle' ? 1900 : style === 'roar' ? 1000 : style === 'smolder' ? 2500 : 1700;
          spread.value = 0;
          // Off the mark at once (no dead beat after the tap), then it eases as the far side fills in.
          spread.value = staged(withTiming(1, { duration: runMs, easing: Easing.out(Easing.quad) }));
        }
        if (style === 'kindle') {
          progress.value = staged(withTiming(1, { duration: 1300, easing: Easing.inOut(Easing.quad) }));
        } else if (style === 'roar') {
          progress.value = staged(withTiming(1, { duration: 620, easing: Easing.out(Easing.cubic) }));
        } else if (style === 'smolder') {
          progress.value = staged(withTiming(1, { duration: 1900, easing: Easing.inOut(Easing.quad) }));
        } else if (skin.ignition.shockwave) {
          // The explosive skins keep their low-damped spring (the overshoot is the point of a detonation).
          progress.value = staged(withSpring(1, { damping: skin.ignition.damping, stiffness: skin.ignition.stiffness, mass: 0.8 }));
        } else {
          progress.value = staged(withSpring(1, { damping: 18, stiffness: 125, mass: 0.8 }));
        }
        ignite.value = staged(withSequence(withTiming(1, { duration: 120 }), withTiming(0, { duration: 700 })));
        if (skin.ignition.shockwave) {
          shock.value = 0;
          shock.value = staged(withTiming(1, { duration: 560 }));
        }
        if (skin.ignition.shake) {
          shakeX.value = staged(withSequence(
            withTiming(-9, { duration: 45 }), withTiming(8, { duration: 45 }), withTiming(-5, { duration: 45 }),
            withTiming(4, { duration: 45 }), withTiming(-2, { duration: 45 }), withTiming(0, { duration: 50 })
          ));
          shakeY.value = staged(withSequence(
            withTiming(7, { duration: 45 }), withTiming(-5, { duration: 45 }), withTiming(3, { duration: 45 }),
            withTiming(-2, { duration: 45 }), withTiming(0, { duration: 50 })
          ));
        }
      } else {
        cancelAnimation(spread);
        spread.value = 1;
        progress.value = withTiming(1, { duration: 220 });
      }
    } else if (!first) {
      // Extinguish also disarms any STAGED ignition payload (delayMs skins): putting the fire out
      // mid-torch-flight must not detonate a ghost bloom/shock/shake over the fading flame.
      cancelAnimation(ignite); cancelAnimation(shock); cancelAnimation(shakeX); cancelAnimation(shakeY);
      ignite.value = 0; shock.value = 0; shakeX.value = 0; shakeY.value = 0;
      // Dying down, it sinks into the wood where it stands (a half-run ignition finishes its run).
      cancelAnimation(spread);
      spread.value = 1;
      progress.value = withTiming(0, { duration: 480 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, reduce]);

  useEffect(
    () => () => {
      cancelAnimation(progress); cancelAnimation(ignite); cancelAnimation(spread);
      cancelAnimation(shock); cancelAnimation(shakeX); cancelAnimation(shakeY);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const uniforms = useDerivedValue(
    () => ({
      u_time: clock.value,
      u_progress: progress.value,
      u_spread: spread.value,
      u_catch: -0.45,
      u_ignite: ignite.value,
      u_shock: shock.value,
      u_intensity: 1.0,
      u_origin: [anchorX + shakeX.value, anchorY + shakeY.value],
      u_scale: uScale,
      ...look,
      u_col0: [col0[0], col0[1], col0[2]],
      u_col1: [col1[0], col1[1], col1[2]],
      u_col2: [col2[0], col2[1], col2[2]],
      u_glow: [glow[0], glow[1], glow[2]],
    }),
    [anchorX, anchorY, uScale, skin.id]
  );

  if (!measured || !visible || !effect) return null;

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Canvas style={StyleSheet.flatten([styles.fill, { width: W, height: H }])}>
        <Fill>
          <Shader source={effect} uniforms={uniforms} />
        </Fill>
      </Canvas>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { position: 'absolute', top: 0, left: 0 },
});
