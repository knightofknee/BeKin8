# BeKin: The Beacons fire review

Reviewed December 3, 2026. Deliverables: this review and three image studies, made with built-in imagegen. This is an art and implementation handoff; no application code or sound files were changed.

Evidence: all five supplied review images, the original transparent `art/in/beacons-main.png`, and the current shader, pyre, scene, skin, art-build, and audio-engine source. The frame strips show sampled states, not continuous motion. Numerical recommendations below are proposed starting values, not measured physical properties or validated device settings.

**Confirmed direction from Brian:** the entire distant chain lights automatically because watching the mountains burn is part of the experience. Keep that behavior, including with zero replies. Friends' replies add names and response accents to the fires; they do not gate ignition. This clarification supersedes the reply-gated description in the original prompt.

## Part 1 — For Brian

### First reaction

The cold mountains and warm answering fires are a strong setting for this small social ritual. The foreground fire currently reads like a bright effect placed in a wooden holder: its white base erases the fuel, while the logs beneath it remain too evenly intact. The wind strip does show substantial changes of lean, so the problem is not simply a lack of motion; the large bright body stays too similar while the upper tip does most of the changing. Keep the scene and the idea, and concentrate on making the wood, flame, and reflected light feel like one event.

### The five changes, ranked

1. **Break up the white base — flame change.** Replace the continuous pale slab with several small hot pockets separated by darker flame and visible fuel. This should recover more realism than adding extra detail to the tip.
2. **Make the wood visibly burn — painting change, with developer layering.** Use charred contact edges, glowing kindling, and short flames that hug the wood. Keep dark bark between bright areas so the pile looks hot from within rather than uniformly orange.
3. **Give the fire more than one kind of movement — flame change.** Keep a stable root, let unequal tongues exchange prominence, and alternate smaller disturbances with occasional sustained gusts. More constant thrashing would make it less convincing.
4. **Make the distant chain more varied and satisfying — flame/scene change.** Give each ridge a recognizable silhouette before adding finer differences in turbulence. Keep the automatic relay across the mountains; friends' replies add names and response accents to that spectacle.
5. **Let the catch be seen and heard before the full burn — flame and sound change.** The strip develops a broad bright base by roughly 0.2–0.4 seconds, too early to read the local catch clearly. Give that spreading action room, and design a quiet, textured sound build that follows it rather than announcing a blast.

### Can it be cuter?

Yes: make it feel familiar, carefully assembled, and pleasant to touch. Round the cut ends slightly, simplify the prickliest kindling, and retain an identifiable knot or irregular log; do not add a face or toy proportions. Image B tests this conservatively. The greatest affection will probably come from the dependable little ritual and a friend's response, not from making the pile itself dramatically cute.

### Sound: what I could and could not judge

I did **not** hear either clip. I could read their metadata, but local AAC-to-PCM decoding failed, and this session has no audio-listening tool. I cannot honestly describe their timbre, say they sound synthetic, judge an audible loop seam, or approve their mix.

Verified: `beacons-ignite.m4a` is 3.600 seconds; `beacons-crackle.m4a` is 20.000 seconds. Both are stereo AAC at 44.1 kHz. The engine plays the crackle as random 4–7-second excerpts with 900 ms crossfades, so listening to the file once would not fully test its in-app behavior. Current playback gains are 0.72 for ignition and 0.32 for crackle; that is about a 7 dB gain difference for identical source signals, **not** a measurement of their actual loudness.

My proposed direction is a close, dry initial catch, a short growth of warm combustion noise, and restrained irregular crackle. Avoid a giant whoosh, impact, magic chime, or cinematic bass hit. A production-ready timing and mix brief follows below; it is a proposed replacement direction, not a verdict on the existing recording.

### What still needs a recording

Provide one 30–45-second native screen recording, at 60 fps if available, with app audio captured: two seconds unlit, confirm, at least 20 seconds burning, a simulated or real friend reply, extinguish, and three seconds after. Include a separate silent pass and a reduced-motion pass if practical. For sound evaluation, also provide decodable WAV copies of both source clips to a session or reviewer that can listen, plus a recording of the actual in-app mix through at least three crossfades.

The strips cannot establish smoothness, frame pacing, flutter speed, whether a flame vanishes between samples, sound latency, audio/visual synchronization, or whether repetitive motion becomes annoying after a minute. The wind strip samples every 0.8 seconds and can miss fast changes entirely. Verify the final result on a phone at its actual size, not only in enlarged stills.

## Part 2 — For the developer

### Coordinate and layer conventions

- `H`: nominal foreground flame height, currently about 136 points (`170 × 0.8`).
- `P`: visible foreground pyre width, approximately 142 points in the brief; confirm the actual viewport. Fractions of `P` refer to the pile, not its padded PNG canvas.
- `h`: height above the flame seat divided by `H`; `h=0` is the kindling bed.
- `Wf`: full nominal flame width. The existing shader's `width` parameter is **half-width / H**: `Wf = 2 × width × H`.
- Layer order: mountains → distant sites/fires → subtle local ground light → cold pyre → staged burning painting/emission → main flame → matching front-log occluder → UI. Smoke stays behind the flame; all effects stay behind UI.
- Exclude the actual measured friend-card rectangles, expanded by 12 points, from flame, spark, smoke, and glow bounds. Being behind an opaque card is not enough: do not let bright fragments peek around its edges. Recheck when cards wrap, text is enlarged, or viewport size changes.

### 1. Remove the white slab and straight luminous seam

**Change and reason:** make brightness come from small moving hot regions rather than a constant pale bottom half.

The current shader adds up to `0.6` to all three color channels near the base, adds the fire-bed contribution on top, and permits RGB output up to `2.0`. Those are plausible contributors to the clipped-looking base; confirm with render comparisons rather than assuming a single cause. Changing hex colors alone will not fix accumulated brightness.

Proposed first tuning pass in `components/BeaconFireSkia.tsx`, gated to The Beacons:

| Control | Starting target |
|---|---|
| Main palette | core `#FFE9AF`, mid `#FFBE59`, tip `#F28732`, glow `#F6A34A` |
| Uniform white core boost | reduce maximum `0.6` to `0.08`; test removing it entirely |
| Fire-bed emission coefficient | reduce `0.55` to `0.12–0.18`; mask it into patches |
| Foreground nominal width | keep `width=0.31` initially, about `0.59P` full width |
| Hot pockets at the root | 3 unequal patches, each `0.07–0.12P` wide, `0.03–0.08H` tall |
| Root negative space | irregular darker gaps totaling roughly 20–35% of the luminous root span |
| Hot-core area | aim for 5–10% of the visible flame area, not an entire broad lower section |
| Seat overlap | extend flame `0.03–0.05H` down behind the top front log; retain its occlusion |
| Local glow | radius about `0.45P`; peak opacity `0.10–0.16`, falling to zero smoothly |

Modulate the pockets with low-frequency fuel-position noise plus independently advected finer noise. A fuel-attached pocket should persist roughly 250–600 ms while its brightness changes; do not turn the root into random holes every frame. Preserve connected flame above the bed, without a pointed lower tip.

Keep the source-over output consistently premultiplied: derive a bounded display color, then multiply by coverage. If an additive glow is retained, give it a separate controlled contribution; do not use unbounded RGB to restore the white plate. A soft exposure shoulder can help, but test it after removing the excess base contributions.

**Layer and exclusion:** main shader behind the front log; emission in the kindling underneath. No horizontal luminous stripe painted over the front log and no glow over cards.

**Pass condition:** at 0.3 s the flame is a local patch; at 1 s some fuel still separates the bright roots; at 2–5 s the top log remains readable against a changing amber fire. In a paused full-burn frame, the brightest region must not span the whole crib opening as one flat bar.

### 2. Integrate the burning wood without losing the staged ignition

**Change and reason:** use Image A for actual char/ember detail, then reveal it locally; a global fade would ignite every course at once.

- Keep the existing cold painting underneath. Use the new burning painting as the full-burn endpoint, with separate masks for the top bed and the three inter-log gaps.
- Initial top-left catch: start near `x=-0.22P` from the pile center, on the top bed. Do not interpret “low on the left” as the lowest log course: this brief's sequence begins inside the top of the crib and works down.
- Top bed begins at 50–100 ms; gap 1 at 900 ms, gap 2 at 1,700 ms, gap 3 at 2,600 ms. Fade each local burning mask over 650–900 ms.
- Reflected warmth begins near the catch at 100–180 ms and spreads across the upper logs by 900 ms. Reach the full intended reflected-light level around 1,600 ms. Reflection may precede local combustion; glowing cracks should not.
- Starting local ember colors: deep red `#B63216`, orange `#F06A1A`, rare gold `#FFBF55`. Leave at least half of each large front log visibly dark bark at steady burn.
- Steady ember variation: about ±6–10% brightness, independently seeded per course. Avoid fading the entire burning PNG up and down: that would pulse the log material too.
- If animated glow layers remain, begin at only 10–20% of their current peak contribution when combined with Image A. Increase only after a phone-size comparison; do not double-light the painted ember bed.
- The small painted flames are a full-burn study. For production, separate or mask them so they can disappear with the main flame rather than remaining frozen above dying coals. Keep their visible height below `0.05P`.

**Asset/build detail:** both edited source PNGs retain the original 1254×1254 canvas. The burning image's exterior alpha matches the original structure outside the short-flame allowance. The original meaningful-alpha bounds are `(63,317)-(1192,1052)`; burning bounds are `(63,303)-(1192,1052)`. The extra 14 source pixels at the top are flame, not a taller structure. These correspond to roughly 1.8 points if the 1129-pixel structural width is rendered at 142 points.

Do **not** independently tight-crop the lit and unlit sprites. Use a single union crop and shared placement, or retain the source canvas and anchor metadata; a crop difference would move the platform and invalidate the front-log cutout. A union crop here is `(63,303,1192,1052)`, using the usual exclusive right/bottom bounds. Update `FRONT_LOG`, `FRONT_ENDS`, `GAPS`, and seat mapping if processed coordinates change. Existing hardcoded masks must not silently retain the old trimmed origin.

Derive the lit front-log overlay from the **same processed burning image**, not the old computed warm tint. Treat cool stone faces separately from emissive kindling when grading: applying the old global night multiplier to all of Image A would dim its embers. Compare on the actual background before choosing the final grade.

**Layer and exclusion:** burning detail stays in the pyre painting and behind/within its matching front-log cutout. It must not spill onto the transparent background as a halo.

**Pass condition:** at 1 s only the upper pile has clearly caught; at 2 s the middle has joined; by 3.5–4 s the deepest gaps glow. During extinguishing, the tall flame and little licking flames disappear in 450–550 ms, while the coal masks fade in about 900, 1,400, 1,900, and 2,400 ms, lowest last. The platform and log edges never jump between states.

### 3. Create several scales of wind and flame motion

**Change and reason:** change the silhouette and internal channels, not just the angle of one luminous cone.

Start the foreground at `tip=0.18`, `tongues=0.60`, `tcount=3`, `licks=0.30`, keeping width near `0.31`. These values are a trial for the existing shader, not guaranteed final settings. Make the three tongues unequal: approximate heights `1.0H`, `0.72H`, and `0.48H`, with varying prominence rather than a fixed crown of three prongs.

| Motion scale | Timing | Visible change |
|---|---|---|
| Root activity | 250–600 ms pocket persistence | Uneven burning gaps; seat drift below `0.01P` |
| Local tongue exchange | 400–1,100 ms, separate phases | One shoulder rises while another thins; changes of `0.08–0.16H` |
| Small flutter | irregular 3–6 Hz | Upper-quarter displacement `0.015–0.035H`, little change at the root |
| Ordinary gust | onset interval 3–7 s; duration 0.8–1.6 s | Tip displacement `0.10–0.22H`; height reduction 4–9% |
| Strong gust | onset interval 12–22 s; duration 1.2–2.1 s | Tip displacement `0.25–0.38H`; height reduction 10–16% |
| Recovery | 400–800 ms | Gradual recovery to the ordinary lean; no spring overshoot |

Use deterministic seeded event times rather than a plainly repeating sine cycle. Maintain a common prevailing wind direction across the scene; each ridge gets a different strength, delay of 100–400 ms, and small local eddy. A rare brief local reversal is fine; avoid sustained nearby fires pointing in opposite directions without a sheltered-ridge rationale. The current per-fire time offsets also alter the sampled wind; split shared environmental wind time from independent flame-texture time if needed.

Apply bend progressively with height, such as a shaped function of `h`, leaving the lowest `0.1H` nearly anchored. Do not scale the entire image side to side. Break off only small tip fragments: 0–2 visible, `0.04–0.10H` long, 120–280 ms lifetime, moving upward around `0.6–1.0H/s` and downwind. Avoid the current broad, detached brown ribbons becoming a persistent second plume above the flame.

Sparks should look like embers rather than glowing beads: foreground core diameter 0.7–1.3 points, halo diameter 2–3 points, 0–3 visible at once, roughly 0.5–1.5 emissions/second at steady burn. Let a strong gust release 2–3 extra sparks, not a shower. Upward speed `0.35–0.7H/s`, lifetime 450–900 ms; fade before the card-exclusion boundary. Color them orange/gold, not white. Do not add a separate particle system if the current shader loop can do this with fewer, smaller kernels.

**Layer and exclusion:** flame and sparks behind UI; faint smoke behind flame. Clip and fade effects before the protected card bounds.

**Pass condition:** a 20-second recording includes recognizable quieter intervals, at least one ordinary gust, and possibly one stronger gust. The logs do not drift. Adjacent frames change continuously, and no single tongue stays the permanent central spire. An arbitrary five-second sample should not look like a repeated animation loop.

### 4. Distinguish distant fires and keep the automatic relay

**Change and reason:** every ridge should contribute its own fire to the spectacle, with a recognizable site for a friend's name when they answer.

The current code already has seven `SITE_LOOKS` profiles, so do not simply add “variation” again. The generated scene currently has **five** actual `BEACONS_SITES`; extra look entries are not extra visible sites. Below are the requested six candidate profiles: use five for existing sites and reserve the sixth for a future ridge only if it fits the layout. Do not add a site behind a friend card just to satisfy the table.

For each row, `Pd` is that distant pile's visible width. Height is the row's nominal flame height, full width is measured across its luminous body, and lean is tip displacement divided by that height. Raggedness is the existing 0–1 `tongues` control as a starting point. Gust amplitude is additional tip displacement/height, not the raw `wind` uniform.

| Ridge character | Full width / Pd | Height / Pd | Raggedness; tongues | Mean lean | Gust amplitude; duration | Mid-color | Catch duration |
|---|---:|---:|---|---:|---|---|---:|
| 1: sheltered, broad | 0.66 | 0.90 | 0.35; 2 unequal | +0.03 | 0.06; 900 ms | `#FFC365` | 1,200 ms |
| 2: low split fire | 0.78 | 0.78 | 0.60; 2 | +0.05 | 0.09; 700 ms | `#FFB552` | 1,050 ms |
| 3: exposed streamer | 0.46 | 1.24 | 0.25; 1 + short shoulder | +0.18 | 0.16; 1,400 ms | `#FFD080` | 1,450 ms |
| 4: broken, quick tongues | 0.65 | 0.96 | 0.72; 3 | +0.10 | 0.13; 850 ms | `#FFAB4B` | 950 ms |
| 5: steady pale flame | 0.52 | 1.08 | 0.25; 2 | +0.04 | 0.05; 1,100 ms | `#FFD58C` | 1,350 ms |
| 6: low, wind-combed reserve | 0.76 | 0.84 | 0.65; 3 | +0.15 | 0.12; 1,200 ms | `#FFBC62` | 1,100 ms |

Convert to the shader's half-width parameter with `width = (fullWidth/Pd) / (2 × height/Pd)`. For example row 1 is approximately `0.367`, not `0.66`. Keep the palette shifts subtle; they are all wood fires. Start distant peaks 15–30% less intense than the foreground peak, then adjust for haze and readability. Keep the hot root patches from clipping before comparing shapes.

Use the shared wind event but apply these smaller visible amplitudes directly. The existing `DISTANT_WIND = 1/3` already reduces gusts; do not accidentally divide the proposed amplitudes by three a second time. Omit most far sparks; a one-pixel glint should be occasional, not every ridge's identifying feature. Keep the flame at or below its adjacent hut's visible height where feasible.

**Confirmed behavior and timing:** preserve `BeaconsScene.tsx` scheduling the entire chain on `active`, regardless of `people`. The first distant fire starts at 2,250 ms, with subsequent starts 3,000–6,000 ms apart. This automatic relay belongs in normal use as well as practice mode. Do not gate ignition on replies or leave sites dark because nobody has answered.

Friends' replies add their names to sites in the chain. Preserve the existing small response accent (`FLARE=1.12`) rather than redesigning the reply behavior as part of this art pass. A name should appear promptly without waiting for the relay to finish, and a reply must not restart the whole chain. On remount into an already-lit beacon, restore the entire chain's current steady state even when there are no replies.

**Layer and exclusion:** distant fires stay at their existing ridge seats; use actual card bounds to keep complete effects clear. No bright flame or label cropped by the setup banner or friend-card edge.

**Pass condition:** with zero replies, the whole distant chain still catches in sequence. A reply adds its name and the existing response accent without restarting the relay; further replies do the same for their sites. At phone size, a broad low fire and a slim exposed fire are distinguishable without inspecting their tiny internal noise.

### 5. Make the ignition a continuous, readable spread

**Change and reason:** make local time since the flame front reached each fuel region control that region's height; changing only a global growth envelope can still create an early broad white wedge.

Retain the existing catch-and-spread architecture. Use a monotonic global envelope as a ceiling, not the mechanism that scales a tiny complete flame into a large one. Give each fuel column a local arrival time, then grow it from its fixed seat over 450–800 ms. Starting global caps: about `0.10H` at 150 ms, `0.28H` at 450 ms, `0.62H` at 900 ms, `0.88H` at 1,400 ms, and `1.0H` at 1,800 ms. No pause between stages; interpolate continuously.

The existing “swell” uses a spring. For this skin, a monotonic timing curve or an explicit capped envelope makes the no-overshoot requirement easier to prove. Set the skin's ignition bloom to zero for the first tuning pass; localized reflected firelight supplies the catch cue. Keep shockwave and shake off. Ordinary flame variation can resume after the initial envelope reaches its endpoint.

#### Proposed 0–5-second score

Times are relative to confirmation; sound events describe the proposed production, not what was heard in the current clips. The distant relay starts automatically, independently of replies.

| Time | Flame | Wood glow and reflected light | Sparks and smoke | Proposed sound |
|---|---|---|---|---|
| 0–0.2 s | Catch at left of top bed; `0.05–0.12H`; only `0.08–0.15P` width active | One amber pocket; adjacent bark edge starts to warm | No spark burst; at most a very faint smoke thread | Soft dry catch by 50–100 ms; no impact or bass hit |
| 0.2–1.0 s | Front travels toward center/right; unequal local columns climb continuously to about `0.65H` | Warmth spreads with the front; first lower gap begins around 0.9 s | First tiny ember after 0.7 s; smoke opacity about 0.04–0.07, drifting with wind | Fine crackle develops; restrained airy combustion grows from roughly 0.3 s |
| 1.0–2.0 s | Right side joins; main body reaches full nominal burn around 1.8 s | Top is established; middle gap starts around 1.7 s; bark stays visible | 1–2 embers; no upward spray; smoke starts thinning | Crackle becomes fuller; steady bed enters at 1.2 s and ramps through 2.4 s |
| 2.0–3.0 s | First modest gust; first distant fire starts catching at 2.25 s, regardless of replies | Lowest gap begins around 2.6 s | Short torn lick may occur; sparks follow gust | Ignition texture blends into loop; no separate reward chime |
| 3.0–4.0 s | Settled uneven foreground burn; first distant fire establishes its own shape | Deepest gap reaches intended glow; local masks flicker independently | Very sparse sparks; smoke remains below card bounds | One-shot tail ends by 3.6 s; loop takes over without a level step |
| 4.0–5.0 s | Ordinary wind regime; distinct tongues keep changing | Stable dark bark plus small fluctuating ember seams | Mostly empty air between occasional embers | Quiet loop continues; no obvious repeating accent |

Keep smoke optional and low contrast (`#738092`, opacity no more than about 0.08 at ignition, 0.03–0.05 in steady burn). Drift with the same wind, rise around `0.2–0.35H/s`, and fade within `0.6–1.0H` above its source or earlier at the card boundary. If it muddies the mountain scene, omit it; smoke is not necessary to sell this improvement.

**Pass condition:** the first 200 ms visibly confirms the action; by 1 s a viewer can still describe where it started; by 2 s it reads as an established fire; by 4 s the fuel bed has joined. No frame exceeds the intended ignition envelope, and no front-log seam switches position.

### Sound production and integration brief

These are creative production targets, pending Brian's listening decision. Do not replace either existing sound yet.

**Ignition one-shot: 3.6 seconds.** Deliver a 44.1 kHz, 24-bit PCM WAV master and the app's AAC export. Keep important content mono-compatible and near center. All relative layer levels below are starting fader settings before final master balancing, with the main crackle layer as 0 dB reference.

| Layer | Entry / exit | Starting relative level | Character |
|---|---|---:|---|
| Dry local catch | 50–100 ms; decay by 300 ms | transient peaks 3–6 dB above ordinary crackle peaks | Small close tinder catch, no explosive pop |
| Fine tinder crackle | 120–1,600 ms | -2 dB | Irregular tiny ticks, initially sparse |
| Warm combustion body | 300–2,600 ms | -8 dB | Soft broadband breath, not a rising cinematic whoosh |
| Established wood crackle | 700–3,000 ms | 0 dB | A few separated woody ticks, no regular rhythm |
| Matching loop-bed tail | 1,800–3,600 ms | -3 dB, then fade | Same acoustic perspective as the steady loop |

Aim initially for the ignition's overall perceived level about 4–6 dB above the settled loop, never a startling jump. Leave at least 2 dB true-peak headroom in the decoded mix, including the one-shot/loop overlap; verify after AAC encoding. This is an engineering check for the producer, not a measurement performed here. Keep low-frequency energy restrained, and avoid relying on sub-bass that does not translate to a phone speaker.

**Steady loop/source bed: retain 20 seconds for the first replacement.** It must support arbitrary random windows because that is how the current engine plays it. Make the entire clip usable steady burning, with no introductory fade, final extinguish, obvious crescendo, recurring signature crack, voice, music, or strong repeating gust. Design a clean end-to-start seam too, but do not rely solely on that seam.

- Continuous soft ember/tinder texture at the mix reference level; a low combustion layer 8–12 dB beneath it; optional broad air movement 12–16 dB beneath it.
- Ordinary tiny crackles about 1–3 per second, irregularly clustered. A stronger woody tick at irregular 3–8-second intervals, roughly 3–5 dB above ordinary tick peaks. Avoid hard spikes that sound like notifications.
- Gentle texture-density changes across 2–5 seconds, within roughly ±1.5 dB overall level. Do not hard-code a loud gust expecting it to coincide with the shader: random excerpt playback breaks that synchronization.
- Keep the existing 900 ms crossfade as an initial candidate. Compare constant-power against the current linear volume ramps for independent noise excerpts; select by actual audition and peak checks, not by assumption. Random windows can overlap related material, so avoid doubling recognizable transients.
- If a later replacement is longer than 20 seconds, update the engine's `CRACKLE_DUR` and safe-offset logic or derive duration from the loaded source. Changing only the file leaves the new material partly unused.

For the new mix, let the one-shot carry the first second. Start the loop quietly around 1,200 ms, ramp it to its settled level by 2,400 ms, and end the one-shot tail by 3,600 ms. The current hook starts the loop with the lit state; this recommendation requires an intentional gain envelope in the engine/hook, not merely a different recording. Preload both assets; measure catch latency and target visual/audio onset within 80 ms on the tested device. That target is not a guarantee from the current playback API.

On extinguish, fade the combustion body with the 450–550 ms flame descent, then allow at most 1,200–1,800 ms of soft crackle tail. On mute or leaving the foreground, cancel scheduled audio starts and stop promptly. Do not play fresh ignition on returning to an already-lit screen. The current hook requests playback in silent mode; explicitly decide whether that matches the user's chosen in-app sound behavior and test it on-device. No distant-fire sound should be necessary to recognize a reply.

### Smaller fixes and validation order

1. **Phone-scale audit first.** Compare original and candidate at the actual 142-point pile width, muted. The detailed paintings are not the success criterion; visible root integration is.
2. **Protect interaction and UI.** The screenshot's setup banner and friend card dominate the upper screen. Keep their function; do not enlarge the fire into them. Ensure the tap area remains reliable even if the painted outline becomes less regular.
3. **Respect reduced motion.** Use a 150–200 ms opacity transition to a fixed established fire, with no gusts, sparks, shake, or ignition replay. Real reply labels must still appear. Stop animation clocks when covered or backgrounded.
4. **Check contact, not a drop shadow.** The current pyre component has a dark ellipse under the platform. If it reads as a detached oval, reduce opacity from 0.55 toward 0.15–0.25 and keep its height within about `0.015P`, or remove it when the painted ledge already supplies contact. Do not add a hard shadow to any PNG.
5. **Avoid a doubled painted seam.** Blink-test lit/unlit at full resolution and phone size. Rebuild the lit front-log cutout from the final burning image and shared crop; a mismatch can recreate the exact bright straight edge this review targets.
6. **Scope shader changes.** This shader is shared by other skins. Gate The Beacons' new base treatment, event wind, and ignition timing so an improvement here does not change an intentionally different style.

Suggested implementation order: base emission → source-art/crop/front-log integration → local ignition → wind regime → distant fire characters, preserving the automatic relay → sound after listening. Record one comparable capture after each major visual change. Validate cold mount, relight, extinguish mid-ignition, the complete relay with zero replies, new reply, card expansion, reduced motion, mute, background/resume, and a skin switch during playback. No app implementation was run or tested as part of this review.

## Part 3 — The three image studies

### A — `art/in/beacons-main-burning.png`

**Test:** burn the existing wood from inside so orange gaps and charred contact edges connect the fuel to the live flame; learn whether the pyre still reads as a separate stand when the white base is removed.

Made as an edit of the original `beacons-main.png`. Same 1254×1254 canvas, registered placement, transparent background, short top flames only. Precision cleanup restores the original exterior alpha outside the small permitted flame region; original source and generated masters remain intact. Internal bark and kindling textures are generated and are not guaranteed pixel-identical, so exact exterior registration is not a claim that every internal feature is unchanged.

The result is deliberately a full-burn endpoint. At phone size it communicates burning gaps well, but its rows can look too evenly hot if shown all at once. Stage its reveal and avoid adding the old full-strength glow on top. It is a candidate for the app after the build/occluder work, not a drop-in replacement for the unlit file.

### B — `art/in/beacons-main-cute.png`

**Test:** make the same unlit pile feel cared for through softer cut ends, clearer growth rings, a recognizable knot, and less prickly kindling; learn whether affection can come from material character while retaining the realistic scene.

Made as a separate edit of the original unlit file, 1254×1254 with genuine transparency. Its silhouette changes slightly by design. The comparison at phone size is subtle: the larger kindling shapes and clearer round ends make it easier to read, rather than turning it into a character. The original remains the production source. Brian should compare this beside it before any swap; if B is chosen, generate a matching burning state for B instead of combining B with A.

### C — `art/in/beacons-concept.png`

**Test:** show the desired warm/cold balance with connected amber flame tongues, visible burning fuel, sparse sparks, and different distant fires; learn what to aim for after removing the white base.

1024×1536 concept painting only. It gives a useful direction for color, flame texture, wind, and integrated light. It simplifies the distant chain and redistributes scenery/sky; it is **not** an exact screenshot replacement or a measured phone layout. The hero occupies somewhat more vertical space than the requested one-third target, and the upper distant fire still needs checking against real card bounds. Keep the app's existing scene placements and UI exclusions; do not copy the concept's layout wholesale or attempt to reproduce every painted flame filament in the shader.

## Delivery and next decisions

- Review: `art/review/chatgpt-fire-review.md`.
- Image candidates: `art/in/beacons-main-burning.png`, `art/in/beacons-main-cute.png`, `art/in/beacons-concept.png`.
- Generation prompts: `art/review/chatgpt-fire-prompts.json`.
- No original art overwritten, no shader/build integration performed, no sound changed.
- Claude's next handoff should list which recommendations were implemented or declined, with reasons, and supply a fresh native capture. Keep the automatic chain lighting; that direction is settled. Brian's remaining decisions are whether to adopt B and which sound direction survives listening.

When requesting approval, summarize the relevant prompt and the intended change alongside the preview. Do not present an unexplained image or a filename as the whole approval request.
