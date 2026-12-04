# BeKin beacon art, part 2: The Library

Replaces Stained Glass (retired 2026-12-01). The idea: your beacon is a green reading lamp on a
library table. Switch it on and the table warms up; a few seconds later the lamps on the other
tables come on one by one, like a study group showing up.

Three images. Same way of working as `art/PROMPTS.md`:

- **One ChatGPT conversation for all three**, so the style carries.
- Save what comes back into `art/in/` with the exact file names given, then tell Claude.
- Claude places them and adds the light, the glow and the answering lamps in code.
- Reroll until the checks under each prompt hold. A pretty image that breaks the layout cannot be
  used.

Style for this skin: realistic digital painting, like the Old Guard castle. Old university reading
room: dark oak, brass, worn leather, tall windows. Quiet, not fantasy-ornate, not a cartoon.

---

## 1. Background -> `art/in/library-bg.png` (portrait 1024 x 1536)

```
A realistic digital painting, portrait orientation, of a grand old university library reading room
late at night, seen from a seat at one of its long oak reading tables, looking down the length of
the room. Dark oak panelling, tall bookshelves with a rolling ladder, a high coffered ceiling, tall
arched windows on the left wall letting in faint cool moonlight. Everything is dark and still: the
room is closed for the night and every lamp is switched off.

Composition, exactly:
- The top fifth of the image is the dark ceiling, fading upward to a single flat near-black
  blue color (#0A0E18) with no detail and no banding at the very top edge.
- The upper middle of the image is calm and dark: the far end of the room, tall shelves and the
  arched windows, low contrast, nothing bright. This area must stay quiet.
- Across the middle, three long reading tables recede into the room, one behind another, slightly
  left, center and right of the view. On each table stand two or three small green-shaded brass
  desk lamps, clearly visible as lamps but all switched OFF and dark. Empty wooden chairs.
- The lower third is OUR table, seen from our seat, slightly from above: a broad dark oak tabletop
  running across the full width. Its CENTER is flat and completely empty for about a third of the
  image width. Nothing stands there. An open book and a pencil lie off to the far left, a closed
  stack of two books off to the far right.
- The bottom tenth is the near edge of the table falling into shadow, fading to near black.

No text, letters, numbers, logos, watermarks, borders or frames. No legible writing on book spines
or pages. No people or animals. No lit lamps, candles, fire, screens or glowing windows anywhere.
No moon or sun disc. Night scene, lit only by faint cool moonlight from the windows on the left.
```

Checks:
- Portrait, not square.
- The center of our table is empty. No lamp on OUR table.
- The other tables have lamps you can pick out, and all of them are off.
- Top edge is one flat dark color. Upper middle is calm (friend tiles sit there).

## 2. Reading lamp, off -> `art/in/library-lamp.png` (square 1024 x 1024, transparent)

Attach the approved background from step 1 as the style reference.

```
Use the attached library painting ONLY as the style, palette and lighting reference. Do not
reproduce the room.

One isolated object on a transparent background, square 1024x1024: a classic banker's desk lamp,
switched OFF. Heavy round brass base, a single curved brass arm, a long horizontal emerald-green
glass shade with a brass rim, and a short brass pull chain with a small ball hanging under the
shade. Slightly worn brass, a few soft scuffs, believable weight. The green glass is dark and
cold: no glow, no light under the shade.

View from the front, slightly from above, so the top of the shade and the whole base are visible.
Realistic digital painting matching the reference. Cool moonlight from the upper left, no warm
light anywhere.

Center the whole lamp with at least 8% fully transparent margin on every side. Genuine transparent
background. No table, no ground, no cast shadow, no background color, no checkerboard, no halo.
No text, letters, logos or watermark. One lamp only, no other objects.
```

Checks:
- Background really is transparent (if not: "same image, transparent background, PNG").
- Whole lamp in frame, base flat and level at the bottom.
- Shade is dark. No glow.

## 3. Reading lamp, on -> `art/in/library-lamp-lit.png` (EDIT of image 2)

Use **edit on image 2**. Do not start a new generation: it will not line up.

```
Same image exactly: same lamp, same position, same size, same transparent background. Change only
this: the lamp is switched ON. The emerald glass shade glows from inside, bright green with a
warm white hot spot along its underside. Warm golden light spills on the brass arm and the top of
the base. The pull chain catches a warm highlight. Keep the transparent background: no light
painted onto any background, no glow halo outside the lamp, no table, no cast light on a surface.
```

Checks:
- Lay it over image 2: the outline must match. If the lamp moved or changed size, redo the edit.
- No glow painted outside the lamp (code adds the pool of light on the table).

---

## What Claude does once the three files are in `art/in/`

- Adds the library to `art/build_skins.py` (this one uses the painted lit lamp instead of the
  computed firelit tint) and builds the app assets.
- New scene: the painting, a warm pool of light on our table when lit, then the lamps on the
  other tables switching on a few seconds apart (marked by hand on the painting).
- No flame and no smoke on this style. Needs a lamp click and a quiet room tone for sound.
- Puts it in the style picker in Stained Glass's old slot.
