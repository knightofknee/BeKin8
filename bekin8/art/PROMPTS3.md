# BeKin beacon art, part 3: The Beacons pyre, burning

One image. It replaces what code fakes today: the app now puts the flame INSIDE the crib (behind
the top front log) and tints a glow into the kindling between the logs. A painting of the same
pyre actually on fire will look far better than that tint.

Same way of working as `art/PROMPTS.md`:

- Use **edit on the existing image** `art/in/beacons-main.png`. Do not start a new generation:
  the logs must stay exactly where they are or it will not line up with the unlit pyre.
- Save what comes back as `art/in/beacons-main-burning.png`, then tell Claude.
- Reroll until the checks hold.

---

## 1. Pyre, burning -> `art/in/beacons-main-burning.png` (EDIT of `beacons-main.png`)

Attach `art/in/beacons-main.png` and use edit.

```
Same image exactly: same log pile, same stone platform, same position, same size, same camera,
same transparent background. Every log and every stone stays exactly where it is. Change only
this: the pile is on fire from the inside.

- The loose kindling packed between the courses of logs is burning: glowing orange and yellow
  deep between the sticks, the sticks themselves dark and charring with bright ember edges.
- The kindling filling the open top of the crib is a bed of bright coals and burning sticks.
- Small flames lick out of the gaps between the logs and curl up around the faces of the logs
  above them. Short flames only, hugging the wood.
- The big logs have caught: blackened, charred bark where the fire touches them, thin glowing
  orange cracks along their top and bottom edges, the round cut ends lit warm.
- Warm firelight on the logs and on the top of the stone platform. The stones themselves are not
  burning and do not move.

Do NOT paint a large fire or a tall flame rising above the pile: the app adds that. Nothing rises
higher than a hand's width above the top logs. No smoke. No sparks flying off. No glow or halo
painted onto the background: keep the background fully transparent. No ground, no cast shadow.
No text, letters, logos or watermark.
```

Checks:
- Lay it over `beacons-main.png`: the outline of the logs and the platform must match. If the
  pile moved, changed size or gained or lost a log, redo the edit.
- Background really is transparent (if not: "same image, transparent background, PNG").
- No tall flame above the pile, and no glow painted outside the pile.
- You can still read each log as a log. It is burning wood, not a ball of fire.

---

## What Claude does once the file is in `art/in/`

- `art/build_beacons.py` builds the lit pyre from this painting instead of tinting the unlit one,
  and cuts the top front log out of it for the piece that is drawn over the flame.
- The computed glow layers (`main-bed.webp`, `main-gap1..3.webp`) are dropped, or kept only as a
  flicker over the painting if it still needs life.
- The fire working its way down the pile on ignition becomes a fade from the unlit painting to
  this one, top first.
