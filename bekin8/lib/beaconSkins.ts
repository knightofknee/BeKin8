// lib/beaconSkins.ts
// Data-driven beacon SKINS. Every per-skin knob is config here, so the scene / structure / fire /
// smoke / sound layers just read a skin and render; adding or retuning a skin never touches engine
// code. Each skin is a full bespoke procedural scene (SVG + Skia, no photos) in its own art style:
//   campfire    - storybook night clearing
//   lakeshore   - driftwood fire on a still lake; the far bank answers and lantern canoes cross
//   oldguard    - castle battlement watchfire
//   beacons     - LOTR signal chain across a mountain range; each distant fire is a real friend (DEFAULT)
//   aurora      - arctic rune stone that lights the northern sky (replaces the old wisp)
//   tower       - Paul Revere's two lanterns, close up
//   lighthouse  - coastal tower + sweeping beam over an animated sea
//   smokesignal - golden-hour mesa fire speaking in discrete white puffs
//   fireworks   - festival rocket over a harbor night; launches + bursts while lit
//   skylanterns - Yi Peng riverside: light a khom loi, release it, the sky answers in lanterns
//   searchlight - 1930s premiere carbon-arc on a city rooftop; its shaft signs the cloud deck
//   storm       - a weathered sky-altar that calls down a real lightning strike
// The `fire` / `smokeKind` fields are AUTHORITATIVE for which overlay layers home renders; nothing
// is hardcoded per structure anymore.

export type BeaconStructureKind =
  | 'lakeshore'
  | 'logs'
  | 'stainedglass'
  | 'castlewall'
  | 'library'
  | 'bonfire'
  | 'mountains'
  | 'aurora'
  | 'tower'
  | 'lighthouse'
  | 'smokesignal'
  | 'fireworks'
  | 'skylantern'
  | 'searchlight'
  | 'storm';

/** Which full-screen overlay renders in home's FIRE slot (topmost, pointerEvents none). 'beam'
 *  routes by structure (lighthouse sweep vs the premiere searchlight's shaft); 'bolt' is the storm
 *  skin's ignition lightning strike (a short-lived front layer, not a persistent fire); 'print' is
 *  a retired stepped-frame experiment (kept dispatchable); 'pyre' is the bonfire's bespoke tongue
 *  flame, which home mounts BEHIND the structure (behind-tiles slot) so the wood sits INSIDE the
 *  fire, with the structure drawing its own front licks. */
export type BeaconFireKind = 'flame' | 'beam' | 'bolt' | 'print' | 'pyre' | 'none';
/** Which full-screen overlay renders in home's SMOKE slot. Despite the name this is really the
 *  "behind-the-friend-tiles effect" slot: the smoke-signal puffs, the fireworks launches/bursts,
 *  the sky-lantern field, and the bonfire's spiraling ember column render here too, so tiles
 *  (priority info) always read over them. */
export type BeaconSmokeKind = 'ambient' | 'signal' | 'fireworks' | 'lanterns' | 'embers' | 'none';

export type BeaconSkin = {
  id: string;
  label: string;
  blurb: string;
  structure: BeaconStructureKind;
  /** Overlay dispatch: what home renders in the fire slot / smoke slot for this skin. */
  fire: BeaconFireKind;
  smokeKind: BeaconSmokeKind;
  /** Where the flame BASE sits within the 180px structure box (0 = top, 1 = bottom). MUST match the
   *  seat line documented in the structure component (0..100 viewBox y / 100). */
  origin: number;
  /** Overall flame scale: Skia flame height = 170 * flameScale px. */
  flameScale: number;
  /** The scene shows the people going BY NAME (The Beacons' chain), so home leaves the names off
   *  the chat pill. Set on any future skin that does the same. */
  showsPeople?: boolean;
  /** Skia flame CHARACTER, so each skin's fire moves differently (not just recolored):
   *  width = half-width as a fraction of flame height (base shader used 0.42),
   *  turb  = sway/turbulence multiplier (1 = base), speed = vertical noise scroll (base 2.4). */
  flameShape: {
    width: number; turb: number; speed: number;
    /** What makes this fire look unlike the others (BeaconFireSkia's FlameLook): tip = width left at
     *  the top, tongues/tcount = how the top edge breaks into separate tips, licks = flame tearing
     *  off above, embers = rising glints, bloom = the catch-light on ignition, lean = wind. */
    tip?: number; tongues?: number; tcount?: number; licks?: number; embers?: number; bloom?: number; lean?: number; wind?: number;
    /** root = wood-fire root and unequal tongues (0/1); grow = how slowly each part comes up on ignition. */
    root?: number; grow?: number;
    /** flair = the top of the flame curls over (0..1); the body and its crackle are untouched. */
    flair?: number;
  };
  /** Flame gradient stops [bottom (hot), top (cool)]. Skia fire reads core[0]/mid[0]/outer[1]. */
  outer: [string, string];
  mid: [string, string];
  core: [string, string];
  /** Warm glow halo behind the flame (glow.center also colors the lighthouse beam). */
  glow: { center: string; edge: string; cy: number; rx: number; ry: number };
  /** Idle flicker amplitudes + speed (SVG fallback flame only). */
  flicker: { sy: number; sx: number; rot: number; period: number };
  ember: { color: string; count: number };
  spark: { color: string; count: number };
  /** Ignition spring + dramatic extras (screen shake + expanding shockwave ring). delayMs holds the
   *  flame back after the lit edge so a structure one-shot can land first (the bonfire's thrown
   *  torch travels 900ms; the flame, bloom, shock, and shake all wait for the impact). */
  /** style = how the flame grows on ignition (see BeaconFireSkia): no skin overshoots its size. */
  ignition: { damping: number; stiffness: number; shake: boolean; shockwave: boolean; delayMs?: number; style?: 'swell' | 'kindle' | 'roar' | 'smolder' | 'catch' };
  smoke: {
    tintLow: string; // warm, near the fire (SVG fallback smoke only; Skia smoke is neutral)
    tintHigh: string; // cool, up high
    opacity: number; // ambient density (Skia: clamp(opacity*2, .35, 1)); signal column density too
    plumes: number; // ambient smoke on/off gate + SVG plume count
    rise: number;
    drift: number;
  };
  /** Per-skin SFX + optional volume trims (1 = engine default). The lantern tower's piano needs to
   *  sit further back than a crackle does. loopMode 'linear' plays the crackle clip start-to-end
   *  on loop from the lit edge (the fireworks show clip is authored to the burst shader's exact
   *  20s schedule); default 'seamless' is the random-window crossfade loop. */
  sound: { ignite: number; crackle: number; igniteVol?: number; crackleVol?: number; loopMode?: 'seamless' | 'linear' };
  /** Tappable-hint copy + a contrast color for the "Tap the {noun}" prompt over THIS skin's scene. */
  tap: { noun: string; tint: string };
};

// Campfire: a STORYBOOK forest clearing at night, PAINTED (gouache) since 2026-11-23: big framing
// trees, a dim forest, trodden earth, and a log teepee in a ring of river stones as the tap target.
// Lightning bugs roam the whole screen and carry the going friends' names. Real Skia flame +
// ambient smoke when lit.
const CAMPFIRE: BeaconSkin = {
  id: 'campfire',
  showsPeople: true, // going friends ride the lightning bugs by name (skins spreading this reset it)
  label: 'Campfire',
  blurb: 'A cozy campfire in a moonlit forest clearing.',
  structure: 'logs',
  fire: 'flame',
  smokeKind: 'ambient',
  // CONE-FROM-WOOD rule (user): the flame base must match the wood's width where it emerges, so the
  // seat sits INSIDE the stack (the wood above the seat burns inside the flame), never perched on a
  // narrow tip with a wider flame floating over it.
  origin: 0.66, // seat inside the painted teepee, in the kindling (sprite box 34..95)
  flameScale: 0.9,
  // Three dancing tongues with the odd lick tearing off: a lively little fire.
  flameShape: { width: 0.23, turb: 1.0, speed: 2.4, tip: 0.22, tongues: 0.8, tcount: 3, licks: 0.45, embers: 4, bloom: 0.3 }, // base ~61px = teepee width at the seat
  outer: ['#FF8A1F', '#D8431A'],
  mid: ['#FFC24A', '#FF7A1A'],
  core: ['#FFF7D6', '#FFCE3E'],
  glow: { center: '#FFD89A', edge: '#FF8A2A', cy: -64, rx: 52, ry: 80 },
  flicker: { sy: 0.1, sx: 0.05, rot: 3, period: 1.5 },
  ember: { color: '#FFCF7A', count: 3 },
  spark: { color: '#FFE0A0', count: 8 },
  ignition: { damping: 12, stiffness: 170, shake: false, shockwave: false, style: 'kindle' }, // catches in the kindling, then climbs
  smoke: { tintLow: '#C7A98A', tintHigh: '#9AA3B2', opacity: 0.3, plumes: 5, rise: 1.0, drift: 24 },
  sound: { ignite: require('../assets/sounds/campfire-ignite.m4a'), crackle: require('../assets/sounds/campfire-crackle.m4a') },
  tap: { noun: 'campfire', tint: '#FFE7B0' },
};

// Lakeshore: a DRIFTWOOD FIRE ON A STILL LAKE at nightfall, and the one skin that acts
// out the whole app: light your shore fire and you are ANSWERED. Beats (t=0 = lit edge): the flame
// catches and warm firelight starts dancing on the near water -> ~3s the FAR BANK answers with a
// tiny fire of its own (thin glint on the water) -> lantern-lit canoes push off the far shore and
// cross the lake to you over the next few minutes, beaching beside your fire and STAYING. Arrivals
// accumulate while the beacon burns (u_lt-driven, never loops or replays; cold lit mounts show
// everyone already arrived). The structure is a pale driftwood teepee flanked by two empty sitting
// logs: seats kept for the friends the fire is calling. Scene: LakeshoreScene (one Skia shader:
// dusk sky, stars, moon glint, mist, treeline, animated water, the answer fire + canoes).
const LAKESHORE: BeaconSkin = {
  ...CAMPFIRE,
  showsPeople: false,
  id: 'lakeshore',
  label: 'Lakeshore',
  blurb: 'A shore fire on a still lake. Light it, and the far bank answers.',
  structure: 'lakeshore',
  fire: 'flame',
  smokeKind: 'ambient',
  // Cone-from-wood: seat y=62 inside the driftwood teepee, where the log spread is ~32 units
  // (~58px). Flame base = 1.74 * width * 170 * flameScale = ~58px at width 0.21, scale 0.95.
  origin: 0.62,
  flameScale: 0.95,
  flameShape: { width: 0.21, turb: 0.95, speed: 2.3 },
  outer: ['#FF8E2A', '#D14A18'],
  mid: ['#FFC24A', '#FF7E1E'],
  core: ['#FFF7DC', '#FFD24A'],
  glow: { center: '#FFD9A0', edge: '#FF8A2A', cy: -60, rx: 50, ry: 78 },
  ember: { color: '#FFCF7A', count: 3 },
  spark: { color: '#FFE0A0', count: 8 },
  // Confident cozy catch: quick spring with a touch of overshoot, no shake (this is the default
  // everyone meets first; the delight lands in the scene's answer beats, not in violence).
  ignition: { damping: 13, stiffness: 165, shake: false, shockwave: false },
  smoke: { tintLow: '#C7A98A', tintHigh: '#9AA3B2', opacity: 0.3, plumes: 5, rise: 1.0, drift: 22 },
  sound: { ignite: require('../assets/sounds/lakeshore-ignite.m4a'), crackle: require('../assets/sounds/lakeshore-crackle.m4a') },
  tap: { noun: 'driftwood', tint: '#FFE7C2' },
};

// Stained Glass: a watchfire drawn as a full-screen leaded window (scenes/StainedGlassScene).
const STAINED_GLASS: BeaconSkin = {
  ...CAMPFIRE,
  showsPeople: false,
  id: 'stainedglass',
  label: 'Stained Glass',
  blurb: 'A watchfire in stained glass. Light it and the window fills with light.',
  structure: 'stainedglass',
  origin: 0.38, // basket rim: the stained-glass scene draws the basket and fire around this seat
  // The fire is IN the glass (scenes/StainedGlassScene): no flame layer, no smoke.
  fire: 'none',
  smokeKind: 'none',
  ignition: { damping: 15, stiffness: 135, shake: false, shockwave: false },
  smoke: { tintLow: '#C7A98A', tintHigh: '#9AA3B2', opacity: 0, plumes: 0, rise: 1.0, drift: 26 },
  sound: { ignite: require('../assets/sounds/oldguard-ignite.m4a'), crackle: require('../assets/sounds/oldguard-crackle.m4a') },
  tap: { noun: 'window', tint: '#F1E6CE' },
};

// Old Guard: a WATCHFIRE ON A PAINTED CASTLE (realistic, night), back 2026-11-23 with Brian's
// art. A deep round iron basket piled with split wood (the tap target) stands on the stone; when
// you light it the stonework warms and, a few seconds later, the distant watchtower on the hills
// lights its own. The curtain wall between two merlons (the tower-platform painting was tried as a
// second skin and cut by Brian 2026-11-23).
const OLD_GUARD: BeaconSkin = {
  ...CAMPFIRE,
  showsPeople: false,
  id: 'oldguard',
  label: 'Old Guard',
  blurb: 'A watchfire in an iron basket on the castle wall.',
  structure: 'castlewall',
  origin: 0.36, // seat in the heaped wood, just under the basket rim (sprite box 13..95)
  flameScale: 1.0,
  // A bulky roaring watchfire: broad to the top, two heavy tongues, flame tearing off, many sparks.
  flameShape: { width: 0.3, turb: 1.05, speed: 2.9, tip: 0.44, tongues: 0.5, tcount: 2, licks: 0.9, embers: 7, bloom: 0.5 }, // base about as wide as the wood load
  glow: { center: '#FFD89A', edge: '#FF8A2A', cy: -70, rx: 60, ry: 92 },
  ignition: { damping: 15, stiffness: 135, shake: false, shockwave: false, style: 'roar' },
  sound: { ignite: require('../assets/sounds/oldguard-ignite.m4a'), crackle: require('../assets/sounds/oldguard-crackle.m4a') },
  tap: { noun: 'basket', tint: '#F1E6CE' },
};

// The Library (2026-12-02, Brian's art): a green banker's lamp on a reading-room table at night,
// for study groups. No fire at all: the lamp's lit state is its own painting, and the scene
// (scenes/LibraryScene) throws its light on the table and then switches on the lamps on the other
// tables one by one. Took Stained Glass's slot.
const LIBRARY: BeaconSkin = {
  ...CAMPFIRE,
  showsPeople: false,
  id: 'library',
  label: 'The Library',
  blurb: 'A reading lamp in a quiet library. Switch it on to invite others.',
  structure: 'library',
  fire: 'none',
  smokeKind: 'none',
  origin: 0.33, // under the shade, where the bulb is (sprite box 8..95)
  glow: { center: '#FFE7AE', edge: '#F2B24A', cy: -20, rx: 60, ry: 60 },
  ignition: { damping: 15, stiffness: 135, shake: false, shockwave: false },
  smoke: { tintLow: '#C7A98A', tintHigh: '#9AA3B2', opacity: 0, plumes: 0, rise: 1.0, drift: 26 },
  sound: { ignite: require('../assets/sounds/library-ignite.m4a'), crackle: require('../assets/sounds/library-crackle.m4a'), crackleVol: 0.7 },
  tap: { noun: 'lamp', tint: '#E4F1DC' },
};

// Bonfire, round 4 (2026-07-29): a BIG COUNTRY BONFIRE UNDER THE SETTING SUN. What makes a
// bonfire read as one (researched + user verdicts): visible BROWN logs and branches in a wide
// criss-crossed cone, flames physically ENGULFING the wood (not perched on it), warm fuel
// colors, and the pyre sitting flush on real ground. The failed rounds broke all of that
// (navy/cream "crates", top-lit, 3-frame flame). This round: proper wood-toned wide pyre
// (structure), the app-standard RANDOMIZED Skia flame (never a repeating frame loop) sized wide,
// standard ambient smoke, and a sunset farmland scene, the only daylight-warm backdrop besides
// the mesa, with the ground plane anchored flush to the pyre's base. KEPT: the thrown torch
// (wood-toned now) and the wide base + wide flame proportions.
// TIMING CONTRACT (t=0 = lit edge): torch flies 0-0.9s (BonfirePyre one-shot) -> impact 0.9s =
// flame spring + shockwave + shake (ignition.delayMs) + the ignite clip's WHUMP -> scene dusk
// deepen + ground light from 0.9s. The ignite m4a is authored to this timeline.
const BONFIRE: BeaconSkin = {
  ...CAMPFIRE,
  showsPeople: false,
  id: 'bonfire',
  label: 'Bonfire',
  blurb: 'A big country bonfire under the setting sun.',
  structure: 'bonfire',
  fire: 'pyre', // bespoke tongue flame behind the wood + front licks in the structure: same plane
  smokeKind: 'ambient',
  origin: 0.78, // seat low in the wide log cone (y=78), where the wood spans ~57 units (~103px)
  flameScale: 1.45, // feeds the tour spotlight pad; the tongue flame tops out ~230px
  flameShape: { width: 0.24, turb: 1.3, speed: 3.0 }, // unused by the tongue flame (sane fallback values)
  outer: ['#FF7A14', '#C81E0E'],
  mid: ['#FFB347', '#FF6A14'],
  core: ['#FFF4D0', '#FFC23D'],
  glow: { center: '#FFD89A', edge: '#FF6A1A', cy: -78, rx: 72, ry: 100 },
  flicker: { sy: 0.18, sx: 0.08, rot: 4, period: 1.0 },
  ember: { color: '#FFB24A', count: 5 },
  spark: { color: '#FFE0A0', count: 20 },
  ignition: { damping: 7, stiffness: 195, shake: true, shockwave: true, delayMs: 900 }, // explosive, on torch impact
  smoke: { tintLow: '#8A8078', tintHigh: '#9AA0A8', opacity: 0.5, plumes: 9, rise: 1.0, drift: 30 },
  // HIDDEN: point at the already-shipped campfire clips so the bespoke bonfire m4a drops out of
  // the bundle while this skin is withdrawn. Restore the bonfire-*.m4a requires if it is revived.
  sound: { ignite: require('../assets/sounds/campfire-ignite.m4a'), crackle: require('../assets/sounds/campfire-crackle.m4a') },
  tap: { noun: 'bonfire', tint: '#FFF2D9' },
};

// The Beacons: the LOTR SIGNAL CHAIN. Cold pre-dawn ridgelines receding into haze; lighting your
// foreground pyre kindles a chain of distant beacons one after another, deep into the range.
const BEACONS: BeaconSkin = {
  ...CAMPFIRE,
  id: 'beacons',
  label: 'The Beacons',
  showsPeople: true,
  blurb: 'Light yours, and watch the mountains answer.',
  structure: 'mountains',
  origin: 0.488, // seat in the kindling bed INSIDE the crib; BeaconPyreFront draws the top front log over the flame
  flameScale: 0.8,
  // A wood fire on a mountain top (2026-12-03, after the ChatGPT review in art/review/): base fills
  // the crib between the side logs; root = hot pockets instead of a white slab, unequal tongues
  // that trade places, fine sparks; grow = each part of the wood comes up slowly once the fire
  // reaches it; wind works on it.
  flameShape: { width: 0.31, turb: 0.85, speed: 2.0, tip: 0.2, tongues: 0.6, tcount: 3, licks: 0.24, embers: 3, bloom: 0.6, lean: 0.04, wind: 1, root: 1, grow: 0.9, flair: 1 },
  // Amber and gold, cream only in the hottest pockets (was near-white through the whole lower half).
  outer: ['#FFC56B', '#F28732'],
  mid: ['#FFBE59', '#FFB347'],
  core: ['#FFE9AF', '#FFD98C'],
  glow: { center: '#F6A34A', edge: '#FF9A3C', cy: -56, rx: 46, ry: 72 },
  flicker: { sy: 0.06, sx: 0.03, rot: 2, period: 2.2 },
  ember: { color: '#FFD98C', count: 2 },
  spark: { color: '#FFE6B0', count: 4 },
  ignition: { damping: 18, stiffness: 125, shake: false, shockwave: false, style: 'catch' }, // catches top left, then races across and surges up
  smoke: { tintLow: '#AEB6C4', tintHigh: '#AEB6C4', opacity: 0.2, plumes: 4, rise: 1.0, drift: 16 },
  sound: { ignite: require('../assets/sounds/beacons-ignite.m4a'), crackle: require('../assets/sounds/beacons-crackle.m4a') },
  tap: { noun: 'pyre', tint: '#E9EEFA' },
};

// Aurora (replaces Will-o'-Wisp): an ARCTIC VIGIL. A carved rune stone on a snowfield; lighting it
// ignites the rune and unfurls aurora ribbons across the whole sky (Skia shader in the scene layer,
// behind the friend tiles). No flame, no smoke; the sky is the fire. Ethereal wisp sounds fit it.
const AURORA: BeaconSkin = {
  ...CAMPFIRE,
  showsPeople: false,
  id: 'aurora',
  label: 'Aurora',
  blurb: 'A rune stone that sets the northern sky alight.',
  structure: 'aurora',
  fire: 'none',
  smokeKind: 'none',
  origin: 0.5,
  outer: ['#37FFB4', '#2FD4FF'],
  mid: ['#9FF0E0', '#5FC8EE'],
  core: ['#FFFFFF', '#BFF4FF'],
  glow: { center: '#BFF4FF', edge: '#3FB8E8', cy: -64, rx: 52, ry: 84 },
  ignition: { damping: 16, stiffness: 140, shake: false, shockwave: false },
  smoke: { tintLow: '#9FE6FF', tintHigh: '#5FC8EE', opacity: 0, plumes: 0, rise: 1.0, drift: 22 },
  // Calm arctic night: deep soft wind + sparse crystalline shimmer (the old wisp clips had insect-y
  // flutters that fought the still-Iceland-sky mood).
  sound: { ignite: require('../assets/sounds/aurora-ignite.m4a'), crackle: require('../assets/sounds/aurora-crackle.m4a') },
  tap: { noun: 'stone', tint: '#D8FBEF' },
};

// Two Lanterns: PAUL REVERE, CLOSE UP. The scene frames the belfry arch (rooftops + harbor + moon
// beyond); the structure is the two big brass lanterns themselves, kindling staggered. The lit sound
// is a soft colonial piano ("Chester", Billings 1770), trimmed quieter than a crackle.
const TOWER: BeaconSkin = {
  ...CAMPFIRE,
  showsPeople: false,
  id: 'tower',
  label: 'Two Lanterns',
  blurb: 'One if by land, two if by sea.',
  structure: 'tower',
  fire: 'none',
  smokeKind: 'none',
  origin: 0.5,
  smoke: { tintLow: '#AEB6C4', tintHigh: '#AEB6C4', opacity: 0, plumes: 0, rise: 1.0, drift: 12 },
  sound: {
    ignite: require('../assets/sounds/tower-ignite.m4a'),
    crackle: require('../assets/sounds/tower-crackle.m4a'),
    igniteVol: 0.8,
    crackleVol: 0.45, // the piano was landing way too loud/aggressive at crackle level
  },
  tap: { noun: 'lanterns', tint: '#EFEAF7' },
};

// Lighthouse: kept (the strongest of the old set). Coastal tower over the animated Skia sea, with the
// full-screen sweeping beam in the fire slot. `glow.center` is the beam/lantern color.
const LIGHTHOUSE: BeaconSkin = {
  ...CAMPFIRE,
  showsPeople: false,
  id: 'lighthouse',
  label: 'Lighthouse',
  blurb: 'A coastal lighthouse. Its beam sweeps the night over a moonlit sea.',
  structure: 'lighthouse',
  fire: 'beam',
  smokeKind: 'none',
  origin: 0.22, // the lantern glass; the beam emanates from here
  glow: { center: '#FFF6D8', edge: '#FFE39A', cy: -64, rx: 52, ry: 80 },
  smoke: { tintLow: '#AEB6C4', tintHigh: '#AEB6C4', opacity: 0, plumes: 0, rise: 1.0, drift: 12 },
  sound: { ignite: require('../assets/sounds/lighthouse-ignite.m4a'), crackle: require('../assets/sounds/lighthouse-crackle.m4a') },
  tap: { noun: 'lighthouse', tint: '#EAF1FF' },
};

// Smoke Signal: a PAINTED DESERT IN DAYLIGHT (travel-poster style), rebuilt 2026-11-23 around the
// smoke itself. A low fire of dry wood under green pine boughs on a sandstone bluff; while lit,
// round puffs climb the whole sky carrying the first names of the friends who are going
// (scenes/SmokeSignalScene, which owns the smoke: no smoke overlay here).
const SMOKE_SIGNAL: BeaconSkin = {
  ...CAMPFIRE,
  showsPeople: true, // going friends' names ride the smoke puffs
  id: 'smokesignal',
  label: 'Smoke Signal',
  blurb: 'A desert fire speaking in slow white puffs.',
  structure: 'smokesignal',
  fire: 'flame',
  smokeKind: 'none',
  origin: 0.74, // seat in the wood under the pine boughs (painted sprite, box 62..95)
  flameScale: 0.5,
  // A low smoldering fire under the boughs: ragged little tips, no sparks to speak of.
  flameShape: { width: 0.24, turb: 0.85, speed: 2.0, tip: 0.2, tongues: 0.6, tcount: 4, licks: 0, embers: 1, bloom: 0.2 }, // base ~36px = the small lay's spread
  outer: ['#FF8A1F', '#D8431A'],
  mid: ['#FFC24A', '#FF7A1A'],
  core: ['#FFF7D6', '#FFCE3E'],
  glow: { center: '#FFD89A', edge: '#FF8A2A', cy: -40, rx: 36, ry: 52 },
  ignition: { damping: 14, stiffness: 150, shake: false, shockwave: false, style: 'smolder' },
  smoke: { tintLow: '#E8EBF0', tintHigh: '#F2F4F8', opacity: 0.5, plumes: 0, rise: 1.0, drift: 14 },
  // Its own dry high-desert fire now (was borrowing the beacons wind clips, which faded to near
  // silence): crisp dry crackle + a soft blanket-lift whoosh that matches the puff releases.
  sound: { ignite: require('../assets/sounds/smokesignal-ignite.m4a'), crackle: require('../assets/sounds/smokesignal-crackle.m4a') },
  tap: { noun: 'fire', tint: '#FFE9C4' },
};

// Fireworks: A BACKYARD ON A SUMMER NIGHT, set up like real life (researched: consumer shells fire
// from an HDPE mortar tube in a wooden rack flat on the lawn; the visco fuse burns ~2-3s before the
// lift charge). Tap = the long fuse visibly burns down (~1.8s, structure one-shot), the mortar
// thumps, a streak climbs from the MUZZLE and the opener breaks into a VOLLEY of bursts; the show
// keeps going while lit (BeaconFireworks, behind-tiles slot). While lit the launch scorches a patch
// of grass that burns as a real flame (the Skia fire, small, anchored at the GROUND: skin.origin is
// the patch, and the shader derives the muzzle 86px above it): that burning patch is what you tap
// to extinguish.
const FIREWORKS: BeaconSkin = {
  ...CAMPFIRE,
  showsPeople: true, // going friends' names write themselves into the bursts
  id: 'fireworks',
  label: 'Fireworks',
  blurb: 'Light the fuse. The night answers in color.',
  structure: 'fireworks',
  fire: 'none', // the lit fire is the structure's own sputtering fuse SPARKLER, not a flame layer
  smokeKind: 'fireworks',
  origin: 0.78, // the GROUND at the rack's base (muzzle = y 30 in viewBox; shader derives it)
  smoke: { tintLow: '#AEB6C4', tintHigh: '#AEB6C4', opacity: 0.5, plumes: 0, rise: 1.0, drift: 0 }, // opacity = show intensity
  // LINEAR loop: the 20s show clip has launch thumps + booms at the burst shader's exact cycle
  // times (volley 2.75/3.03/3.30, singles 7.0/10.8/14.4/18.0); both clocks start at the tap.
  // WAV on purpose: AAC adds priming samples on every loop pass (~50-100ms slip per cycle) and the
  // audio audibly fell behind the visuals after a few minutes; PCM loops sample-accurately.
  sound: {
    ignite: require('../assets/sounds/fireworks-ignite.m4a'),
    crackle: require('../assets/sounds/fireworks-crackle.wav'),
    loopMode: 'linear',
  },
  tap: { noun: 'firework', tint: '#FFD9A0' },
};

// Sky Lanterns: YI PENG ON THE PING RIVER. The only skin whose ignition physically LAUNCHES the
// beacon: the khom loi on its bamboo stand catches, swells taut, tugs, and RELEASES (structure
// one-shot, 3.2s), handing off at t=3.0 to a hero lantern rising in the behind-tiles layer while a
// cell-hashed field of hundreds drifts up the sky (BeaconSkyLanterns; smoke.opacity = field
// density). Water glints + krathong floats live in the scene. fire 'none': the stand's little clay
// fuel pot is the lit cue and extinguish target.
const SKY_LANTERNS: BeaconSkin = {
  ...CAMPFIRE,
  showsPeople: false,
  id: 'skylanterns',
  label: 'Sky Lanterns',
  blurb: 'A paper lantern released to join a thousand wishes.',
  structure: 'skylantern',
  fire: 'none',
  smokeKind: 'lanterns',
  origin: 0.4, // the lantern body's center at viewBox (50,40); the hero rises from exactly here
  glow: { center: '#FFD89A', edge: '#FF9A3C', cy: -64, rx: 52, ry: 80 },
  ignition: { damping: 16, stiffness: 140, shake: false, shockwave: false },
  smoke: { tintLow: '#FFD9A0', tintHigh: '#FFC97E', opacity: 0.5, plumes: 0, rise: 1.0, drift: 12 },
  // HIDDEN: point at the already-shipped campfire clips so the bespoke skylantern m4a drops out of
  // the bundle while this skin is withdrawn. Restore the skylantern-*.m4a requires when it is revived.
  sound: { ignite: require('../assets/sounds/campfire-ignite.m4a'), crackle: require('../assets/sounds/campfire-crackle.m4a') },
  tap: { noun: 'lantern', tint: '#FFE9C4' },
};

// Searchlight: A 1930s HOLLYWOOD PREMIERE from a city rooftop. Throw the contactor lever, the
// carbon arc strikes with a sputter, and a tight blue-white shaft sweeps the sky in lockstep with
// the rotating barrel, terminating in a bright disc on the cloud deck where the BeKin emblem reads
// as a DARK shadow inside the light (real bat-signal physics: the cutout blocks the beam, the
// cloud lights up around it). glow.center is the arc/beam color, lighthouse-style.
const SEARCHLIGHT: BeaconSkin = {
  ...CAMPFIRE,
  showsPeople: false,
  id: 'searchlight',
  label: 'Searchlight',
  blurb: 'Throw the lever. Put your sign on the clouds.',
  structure: 'searchlight',
  fire: 'beam',
  smokeKind: 'none',
  origin: 0.3, // the lens center at viewBox (50,30); the shaft leaves from exactly here
  glow: { center: '#EAF4FF', edge: '#9FC8F0', cy: -64, rx: 52, ry: 80 },
  ignition: { damping: 15, stiffness: 140, shake: false, shockwave: false },
  smoke: { tintLow: '#AEB6C4', tintHigh: '#AEB6C4', opacity: 0, plumes: 0, rise: 1.0, drift: 12 },
  // HIDDEN: point at the already-shipped campfire clips so the bespoke searchlight m4a drops out of
  // the bundle while this skin is withdrawn. Restore the searchlight-*.m4a requires when it is revived.
  sound: { ignite: require('../assets/sounds/campfire-ignite.m4a'), crackle: require('../assets/sounds/campfire-crackle.m4a') },
  tap: { noun: 'searchlight', tint: '#E7F1FF' },
};

// Storm Caller: a weathered SKY-ALTAR on a dark moor calls down a REAL lightning strike (research
// anatomy: St. Elmo's corona at the rod tip, a stepped leader descending in discrete steps, the
// rod's upward streamer, a blinding return stroke + full-screen flash, strobing restrikes). fire
// 'bolt' is that short-lived front layer; the lit idle is sheet lightning rolling INSIDE the
// scene's clouds plus rain, and the rod's corona is the extinguish target.
const STORM: BeaconSkin = {
  ...CAMPFIRE,
  showsPeople: false,
  id: 'storm',
  label: 'Storm Caller',
  blurb: 'Call the sky down to the rod.',
  structure: 'storm',
  fire: 'bolt',
  smokeKind: 'none',
  origin: 0.14, // the air terminal's TIP at viewBox (50,14); the bolt attaches exactly here
  glow: { center: '#CFC4FF', edge: '#8F7BFF', cy: -64, rx: 52, ry: 80 },
  ignition: { damping: 14, stiffness: 150, shake: false, shockwave: false },
  smoke: { tintLow: '#AEB6C4', tintHigh: '#AEB6C4', opacity: 0, plumes: 0, rise: 1.0, drift: 12 },
  // HIDDEN: point at the already-shipped campfire clips so the bespoke storm m4a drops out of the
  // bundle while this skin is withdrawn. Restore the storm-*.m4a requires when it is revived.
  sound: { ignite: require('../assets/sounds/campfire-ignite.m4a'), crackle: require('../assets/sounds/campfire-crackle.m4a') },
  tap: { noun: 'storm rod', tint: '#DCE4F7' },
};

// HIDDEN / WORK IN PROGRESS (Round 50, 2026-07-06): Sky Lanterns, Searchlight, and Storm Caller are
// built end to end (registry entries here + their scene/structure/effect components + dispatch cases
// in BeaconScene/BeaconStructure/home + sounds) but WITHDRAWN from users pending rework, so they are
// NOT in BEACON_SKINS and never appear in the picker. getSkin() falls back to the default for their ids,
// so a persisted selection self-heals. Re-enable by moving one back into BEACON_SKINS. User feedback
// that must be addressed first:
//   Sky Lanterns  - the "field" reads as a bunch of random light dots, not actual lantern shapes; the
//                   sound is bad.
//   Searchlight   - the emblem looks random and does not project across the whole cloud deck; the
//                   sound is bad.
//   Storm Caller  - the rain/storm ambience is good, but the LIT state reads as random: nothing looks
//                   actually lit when you light it.
//   Bonfire       - withdrawn 2026-08-30: the weakest of the visible set after four redesign
//                   rounds never landed; replaced by Lakeshore as part of the new-default push. A
//                   persisted 'bonfire' selection self-heals to the default via getSkin.
// Kept referenced here (not merged into BEACON_SKINS) so they stay live, type-checked code.
export const HIDDEN_BEACON_SKINS: BeaconSkin[] = [SKY_LANTERNS, SEARCHLIGHT, STORM, BONFIRE];

// The Beacons is the DEFAULT (the home screen every new user meets), chosen by Brian on 2026-10-08
// once its chain showed real friends (lit beacons / "I'm in" answers). Campfire was the default
// before that; Lakeshore was tried on 2026-08-30 and rejected before it shipped. Anyone who picked a
// style keeps it; only people who never chose one move to the new default.
// LAKESHORE is retired from the picker (Brian, 2026-11-21: "kind of sucks"); its code stays until
// the slot is reused. OLD GUARD is gone as a skin: its stained-glass rebuild became STAINED GLASS,
// and a new Old Guard (a realistic castle wall, from painted art) is planned. Anyone whose saved
// style was 'lakeshore' or 'oldguard' falls back to the default via getSkin.
// STAINED GLASS is retired from the picker (Brian, 2026-12-01: hard on the eyes, bad unlit, and
// glass is not a way to signal anyone). Its slot goes to THE LIBRARY (a reading-room desk lamp, for
// study groups), in since 2026-12-02: 9 styles again.
void LAKESHORE;
void STAINED_GLASS;
export const BEACON_SKINS: BeaconSkin[] = [BEACONS, CAMPFIRE, LIBRARY, OLD_GUARD, SMOKE_SIGNAL, AURORA, TOWER, LIGHTHOUSE, FIREWORKS];
export const DEFAULT_SKIN_ID = 'beacons';

export function getSkin(id: string | null | undefined): BeaconSkin {
  // Unknown ids (including the retired 'wisp', 'lakeshore' and the withdrawn 'bonfire') fall back to the
  // default, The Beacons.
  return BEACON_SKINS.find((s) => s.id === id) ?? BEACONS;
}
