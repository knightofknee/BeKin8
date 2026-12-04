# BeKin beacon art, part 3: a full review of the fire (The Beacons)

This one is not just an art order. It asks ChatGPT to judge the whole thing (the flame, how it
lights, how it burns, the logs, the sound), tell us what to fix, and make 2 or 3 images we can
learn from or use.

## How to run it

1. Start a NEW ChatGPT conversation.
2. Attach these files (all in this repo):
   - `art/review/1-ignition-strip.jpg` : lighting it, frame by frame, 0.1s to 3.3s after the tap
   - `art/review/2-burning-in-wind-strip.jpg` : the same fire 6s to 15s in, one frame every 0.8s
   - `art/review/3-lit-full-screen.jpg` : the whole phone screen, lit, distant beacons answering
   - `art/review/4-unlit-full-screen.jpg` : the whole phone screen, before lighting
   - `art/review/5-lit-pyre-closeup.jpg` : the pyre and the base of the flame, close
   - `art/in/beacons-main.png` : the pyre painting itself (transparent background)
   - `assets/sounds/beacons-ignite.m4a` : plays once when you light it (3.6s)
   - `assets/sounds/beacons-crackle.m4a` : loops while it burns (20s)
3. Paste the prompt below.
4. Save the reply as `art/review/chatgpt-fire-review.md` and the images into `art/in/` with the
   file names the prompt gives. Then tell Claude.

If ChatGPT says it cannot open the sound files, tell it to describe what it would need and carry
on with the rest. A screen recording would beat the strips; attach one if you have it.

---

## The prompt

```
I am building a phone app called BeKin. You light your beacon when you are free to hang out, your
friends are told, and they answer. The beacon is the one thing in the app that has to feel great:
people tap it, watch it catch, and that moment is the whole product. I want you to review it hard
and help make it better. I am the designer and owner. A developer (Claude, an AI) will read your
answer too and turn it into code, so I need an answer that works for both of us.

BACKGROUND: THE APP AND THE IDEA

BeKin is for a small circle of real friends. No strangers, no ads, no feed built to keep you
scrolling. The line on our site is: "Light the beacon when you're down to hang."
- You open the app and the beacon is the home screen. It is the centre of everything.
- You tap the pyre, a small card confirms who will be told, and it lights. That is usually once
  a day. It burns until you put it out or until 4am.
- Your friends get an alert, tap "I'm in", and the plan comes together in the beacon's chat.
- The idea behind the picture is the old one of signal fires on mountain tops: one is lit, the
  next ridge sees it and lights its own, and the word travels. In the app each distant fire that
  lights is a real friend who said "I'm in", so the chain of fires IS the answer to your call.
- The very first thing a new person does, before they have any friends in the app, is light a
  practice beacon. So this fire is also our first impression.
- It is a phone app, held in one hand, often glanced at for a few seconds. The pyre and flame
  together take up about a third of the screen height. Many people have sound off.
- The feeling we want: warm, a little grand, a small ritual you are glad to do. Lighting it
  should feel like you did something real, and seeing a far ridge light up should feel like a
  friend waving back.
- There are other visual styles a person can pick. This one, The Beacons, is the default, so it
  is the one that matters most.

WHAT WE ALREADY TRIED AND THREW OUT (do not suggest these again)
- A flame that grows from the centre outward, or inflates from a point. It read as a computer
  effect. Real fires are lit in one spot, then spread.
- A flash, a pop bigger than the final size, or a bounce when it lights.
- A flame with a pointed, triangle bottom floating above the wood.
- A flame sitting on top of the logs with clean dark logs under it.
- A hard drop shadow under painted objects.
- Anything that covers the friend cards.

WHAT YOU ARE LOOKING AT

The scene is a cold mountain range at night. In the foreground is my own signal pyre: a crib of
cut logs packed with kindling, on a dry-stone platform. On the ridges behind it stand small huts,
each with its own little pyre. When I light mine, the distant ones light one after another (the
first about 2 seconds later, then one every 3 to 6 seconds), and my friends' names appear on them
as they answer. Friend cards sit in the upper middle of the screen and must stay readable, so
nothing bright or busy may cover that area.

How it is built (this limits what can change):
- The pyre and the huts are painted images (PNG, transparent background). I generate them with
  you. The pyre is drawn about 142 points wide on a phone.
- The flame is NOT a painting. It is drawn live by a 2D shader, about 136 points tall. The
  developer can change its width, how pointed the tip is, how many tongues the top breaks into,
  how much flame tears off above it, how it leans and gusts in wind, the sparks, the glow, and
  its colours (now: core #FFF7D6, mid #FFE0A0, tip #FF9A3C, glow #FFD89A).
- Layers, back to front: mountains, distant huts and their fires, my pyre, a glow painted into
  the kindling between the logs, the flame, then the top front log drawn again over the base of
  the flame, so the fire comes up out of the crib.

What happens when I light it (see the ignition strip):
- 0.0s  I confirm. A light catches low on the left of the kindling.
- 0 to 1.7s  The fire runs across the wood and climbs as it goes. No pop, no flash, no bounce.
- 0.6s  The logs take a warm firelight tint.
- 0.25s, 1.1s, 2.1s, 3.3s  The kindling starts to glow: the top of the crib first, then each gap
  between the log courses going down, as if the fire is working its way into the pile.
- From then on it burns in gusty wind: it leans, the top whips, pieces tear off, sparks go
  downwind (see the wind strip). The glow in the kindling flickers.
- Putting it out: the flame sinks into the wood in half a second and the coals fade over the next
  two seconds, lowest last.

Sound: one clip when it lights and one loop while it burns. I usually have sound off, so nobody
has really judged these. Please listen to both if you can.

WHAT WE LIKE AND WANT TO KEEP
- The fire glowing inside the kindling between the logs.
- The flame coming up out of the crib behind the top log, not sitting on top of the wood.
- It catches in one place and spreads. It does not appear out of nowhere or inflate from a point.
- It never pops bigger than its final size and shrinks back.
- The distant beacons answering one by one, with friends' names.
- The realistic painted look of the mountains. Calm and a little grand, not a cartoon explosion.

WHAT BOTHERS ME (target these)
- The flame itself has become less interesting to look at. It is on a mountain peak: there should
  be real wind in it, of different kinds.
- The distant beacons look too alike. Each ridge should have its own fire.
- The fire and the logs have felt like two separate things. The fire should be burning the wood.
- Earlier versions felt uncanny, like a computer effect. I want it to feel like a fire.
- The bright white block at the base of the flame, and the straight line where it meets the top
  log.
- I do not know if the sound is any good, or if it matches what happens on screen and when.
- Could the fire be cuter somehow? Could the logs? I do not mean childish. I mean something a
  person grows fond of and wants to tap. Tell me honestly if that fights the realistic scene.

WHAT I WANT FROM YOU

PART 1, FOR ME (plain language, no jargon, short)
1. Your honest first reaction in three or four sentences. What works, what looks off.
2. The five changes that would improve it most, ranked, one or two sentences each. For each, say
   whether it is a painting change (you make it), a flame change (the developer does it), or a
   sound change.
3. The cuteness question: yes or no, and how, in a few sentences.
4. The sound: what you hear in each clip, whether it fits, and what you would want instead.
5. Anything you cannot judge from still frames, and exactly what you would need to judge it.

PART 2, FOR THE DEVELOPER (precise, numbers wherever you can)
For each change in your ranked list, and any smaller ones worth doing:
- What to change and why, in one line.
- The numbers: timings in milliseconds, sizes as a fraction of the flame's height or the pyre's
  width, colours as hex, how fast things move, how often a gust comes and how long it lasts.
- Which layer it belongs to, and what it must not cover.
- How to tell it worked: what a person should see, second by second.
Also:
- A second-by-second plan for an ideal ignition, 0 to 5 seconds, covering flame, glow in the
  wood, firelight on the logs, sparks and smoke, and what is heard at each moment.
- A table for six distant fires that makes each one its own: width, height, how ragged, lean,
  how hard the wind hits it, colour shift, how fast it catches.
- For sound: a spec for a better ignite clip and a better loop (length, the layers in it, when
  each comes in, loudness relative to each other), written so someone could produce them.
Stay inside what a 2D flame shader and stacked painted images can do. No 3D, no video.

PART 3, IMAGES (2 or 3, each one a guess we can learn from)
For every image, first write one line saying what idea it tests and what you expect we will
learn from it. Then make it.

Image A. The pyre, burning. EDIT the attached beacons-main.png. Save name:
beacons-main-burning.png
  Same image exactly: same log pile, same stone platform, same position, same size, same camera,
  same transparent background. Every log and stone stays exactly where it is. Change only this:
  the pile is on fire from the inside. The kindling between the log courses is burning, glowing
  orange and yellow deep between the sticks, the sticks dark and charring with bright ember
  edges. The kindling in the open top of the crib is a bed of coals. Small flames lick out of the
  gaps and curl up the faces of the logs above them, short flames only, hugging the wood. The big
  logs have caught: charred bark where the fire touches them, thin glowing cracks along their
  edges, the cut ends lit warm. Warm firelight on the logs and the top of the platform. Do NOT
  paint a large fire or a tall flame above the pile: the app adds that. Nothing rises higher than
  a hand's width above the top logs. No smoke, no flying sparks, no glow or halo on the
  background, no ground, no cast shadow, no text or watermark.

Image B. Your best answer to "cuter". EDIT the attached beacons-main.png, unlit. Save name:
beacons-main-cute.png
  The same pyre in the same place, same size, same transparent background, still unlit, still at
  home in the realistic night scene, but changed however you think would make a person fond of
  it. Say in your one line what you changed and why.

Image C (optional). The moment at its best. A portrait phone-screen picture (1024 x 1536) of how
you think the lit beacon should look at full burn in this scene, flame and all. This is concept
art for us to aim at, not a file for the app, so here you may paint the flame. Save name:
beacons-concept.png

Rules for A and B: one object on a genuinely transparent background, nothing outside the pile's
outline except the small flames in A, no text, no logos, no watermark. If I lay A over the
original, the logs and stones must line up.
```

---

## What Claude does with the answer

- Reads `art/review/chatgpt-fire-review.md`, turns Part 2 into changes to the flame shader
  (`components/BeaconFireSkia.tsx`), the pyre layers (`components/structures/BeaconPyre.tsx`) and
  the distant fires (`components/scenes/BeaconsScene.tsx`), and reports back which suggestions
  were taken and which were not, with the reason.
- Image A: `art/build_beacons.py` builds the lit pyre from the painting instead of tinting the
  unlit one, and cuts the top front log out of it for the piece drawn over the flame. The computed
  glow layers stay only as a flicker if the painting still needs life.
- Image B: shown to Brian beside the current pyre before anything is swapped. Not used unasked.
- Image C: reference only.
- Sound: nothing changes until Brian has listened and picked a direction.
