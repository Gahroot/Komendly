# Moves: small, proven pieces of hierarchy and motion

These are options, not templates. Mix any of them into any design, restyle them for this brand, or skip them all.
They are distilled from the reference testimonial ad the studio is measured against (hook over the face, captions,
number pops, typing bridge, card fan, end card). `preview.jpg` shows each one in motion. `preview.html` is the
working source: every snippet below is in it under its `// MOVE n` comment (seek-safe GSAP, no timers, no
Math.random). Words, colours and sizes are placeholders for a 1080x1920 frame; for 1920x1080, scale the type by
about 0.85.

## The type scale (what makes these read as designed)

Every frame has one hero and a clear order. Use 3-4 tiers and keep about 2x between neighbouring tiers:

| tier | 9:16 size | style | job |
|---|---|---|---|
| hero | 220-300px | display, often the accent colour | ONE number or word per moment ($5,000, 24, Free.) |
| headline | 120-150px | display serif; one italic accent word in the accent colour | the line of the beat |
| body / captions | 88-100px | heavy sans, white with a soft shadow | what they say |
| label | 46-64px | uppercase, tracked +.06-.12em, heavy sans | kicker over a headline, label under a number |

Emphasis: in each line choose the one word that carries the meaning (the result, the number, the offer) and give it
exactly one extra tier: the accent colour, italic or a bigger size. Two emphasised words in one line cancel out.

Restraint: at any moment there is one hero, plus at most one supporting element (a label, a plate). A new element
has to replace something or wait until the frame is clear. Over talking footage the captions and the pops ARE the
design, so a static badge, chip or stat box parked over them for seconds competes with them and breaks the hierarchy.

## MOVE 1: tiered headline (hook, scene titles)
Kicker (label tier) > line (headline tier) > accent words. Frame 0 is already readable (it's the thumbnail), the words
settle with a short blur-rise, and the emphasised word lands last with a small scale beat.
```html
<div class="tier-head" id="hook"><div class="kicker">Local roofer</div>
  <span class="line"><span class="w">closed</span> <b class="w">$5,000</b></span>
  <span class="line"><em class="w">in 24 hours.</em></span></div>
```
```js
words.forEach((w, i) => tl.fromTo(w, { opacity: .5, y: 40, filter: "blur(6px)" }, { opacity: 1, y: 0, filter: "blur(0px)", duration: .34, ease: "expo.out" }, .12 + i * .16));
tl.fromTo("#hook b", { scale: 1 }, { scale: 1.12, duration: .16, yoyo: true, repeat: 1 }, .75);
tl.to("#hook", { opacity: 0, y: -40, filter: "blur(8px)", duration: .28, ease: "power2.in" }, 2.8);
```

## MOVE 2: word-timed captions with an active word
2-4 words per caption, shown from the first word's start to the last word's end (word times from kit/bin/cut.mjs). The
spoken word lights up in the accent colour. Low in the frame (about 65% down on 9:16), clear of the face.
```js
tl.fromTo(cap, { opacity: 0, y: 24 }, { opacity: 1, y: 0, duration: .16, ease: "expo.out" }, firstWord.start - .04);
words.forEach((w, i) => tl.to(w, { color: ACCENT, scale: 1.06, duration: .08 }, t[i]).to(w, { color: "#fff", scale: 1, duration: .12 }, t[i + 1] ?? end));
tl.to(cap, { opacity: 0, duration: .1 }, end);
```

## MOVE 3: number pop (on the exact spoken word)
The hero tier, alone: the caption steps aside, the number overshoots in and counts up, its label (label tier, 2-3
words) follows word by word, then it leaves before the next caption.
```js
tl.set(caps, { opacity: 0 }, t0);
tl.fromTo(pop, { opacity: 0, scale: .6, y: 40 }, { opacity: 1, scale: 1, y: 0, duration: .3, ease: "back.out(2.2)" }, t0);
tl.fromTo(n, { v: 1000 }, { v: 5000, duration: .5, ease: "power3.out", onUpdate: () => num.textContent = "$" + Math.round(n.v).toLocaleString("en-US") }, t0);
tl.fromTo(label, { opacity: 0, y: 30 }, { opacity: 1, y: 0, duration: .22 }, t0 + .25);
```

## MOVE 4: lower third (name plate)
Name (display, 60-64px) > site (accent, 44-48px) > town (40px, 86% opacity) on a dark translucent plate with an accent
bar that draws first. Top-left on 9:16 (clear of captions and face); bottom-left on 16:9. In with the speaker, out before
the scene change.

## MOVE 5: typing UI beat (a website, search or chat)
Headline tier above ("Put in your *website.*"), a big field (at least 85% of the frame width) where the text types at
about 16 characters a second, then the button rises, the cursor glides in and presses it (scale .93 yoyo).
```js
tl.to(typed, { n: URL.length, duration: 1, ease: "none", onUpdate: () => url.textContent = URL.slice(0, Math.round(typed.n)) }, t);
tl.to(btn, { scale: .93, duration: .08, yoyo: true, repeat: 1 }, tClick);
```

## MOVE 6: card fan (their real work, ads or products)
2-4 real images arrive as a stack from below (staggered .1s), then fan out to about -10/0/+10 degrees with back.out, and
the outer cards breathe. The headline above names the result with one emphasised phrase. Keep every card inside the
frame at its rotated size.

## MOVE 7: wipe transition
A brand-colour panel (skewed, wider than the frame) sweeps in over the cut, the scenes swap under it, and it sweeps out
the other side. Variants: a mask wipe (clip-path inset), a whip (blur-x on both scenes), a zoom-through a word.
```js
tl.to(wipe, { x: "0%", duration: .26, ease: "power3.in" }, t);
tl.set(oldScene, { opacity: 0 }, t + .26).set(newScene, { opacity: 1 }, t + .26);
tl.to(wipe, { x: "120%", duration: .3, ease: "power3.out" }, t + .28);
```

## MOVE 8: one-word hero, then the end card
A single word in the hero tier (italic display, accent) with a small sub line under it, alone on screen for about a
second. End card: logo small at the top > headline (headline tier, one italic accent word) > the CTA pill (accent, pops
with back.out) > a small sub line with one accent phrase > the mascot or a brand photo. Something keeps moving to the
last frame (the mascot bobs, the pill breathes).

## Photo-led promo moves (from kit/starters/service-promo.html; each is a builder there you can lift)

## MOVE 9: full-bleed push-in hook with a letter-built hero word
The photo fills the frame and pushes in fast (scale 1.38 to 1.08 in ~1 s, expo.out), then punches once (+6%) on the accent
beat. Over a bottom scrim: an accent bar draws down the left edge, the kicker slides in, the hero word (300-360px display)
builds letter by letter out of a clip-path mask, the italic accent line blur-rises under it, and an underline sweeps.
```js
tl.fromTo(img, { scale: 1.38 }, { scale: 1.08, duration: 1.1, ease: "expo.out" }, T);
tl.fromTo(heroChars, { yPercent: 115, rotation: 6 }, { yPercent: 0, rotation: 0, duration: .55, ease: "expo.out", stagger: .05 }, T + .3);
```
Mask with `clip-path: inset(-25% -6% 0 -6%)`, not overflow:hidden (the frame check reads overflow clipping as cut-off text).

## MOVE 10: photo tiles + word swap
3 tall photo strips split in from alternating sides (top/bottom, staggered .1 s), each image pans slowly inside its tile.
Under them one hero-tier word per service swaps every ~0.7 s (old word up out of a clip box, new word up in); the matching
tile lights up (others dim to .4 and shrink to .97) and an accent bar slides under it. The last word takes the accent.

## MOVE 11: split counter
The photo masks in on the top half (`clip-path: inset(0 0 100% 0)` to `inset(0)`), the lower half is a solid brand-colour
panel, a light rule draws across the seam, the number (hero tier, ~340px) pops and counts up, stars pop in one by one,
then the label (body tier) rises word by word. Only real numbers (rating, reviews, years).

## MOVE 12: checklist card
Full-bleed photo with a slow push and a top scrim for the headline; a light card rises from the bottom; each item ticks
on ~0.6 s apart: the ring draws (`pathLength="1"`, dashoffset 1 to 0), the tick draws, the text brightens and slides in.

## MOVE 13: service-area map pin
Roads draw on in the brand tint (thin, low opacity) with one thick highway, the map settles from scale 1.15, the pin
drops (power3.in) and squashes on landing with a shadow growing under it, 2 rings ripple out, the headline rises
("Serving _[Area]_"), and town chips pop in (back.out, stagger .09). Real towns from their site only.

## MOVE 14: transitions that carry the cut
- zoom-through: the old scene scales to ~1.9 with blur and fades while the new one settles from 0.8.
- whip: the old scene flies out sideways with blur(24px), the new one flies in from the other side.
- iris: the new scene opens as a growing `clip-path: circle()` from the last hero point (the pin), into the end card.
Vary them through the video; the brand-colour wipe (MOVE 7) is one of four, not the only one.

## MOVE 15: end card with an arch-masked photo
Logo > headline (one italic accent word) > CTA pill (accent, pops, then breathes to the last frame) > sub line, and a
brand photo rising from the bottom edge inside an arch (border-radius on the top corners) with an accent outline that
follows it up. The shape can echo the trade (an arch for windows, a house for home services, a circle for clinics).

## Still-photo edit moves (pro short-form edit from still photos; helpers in kit/starters/service-promo.html)

From the reference study of still-object edits: a new shot every 0.5-1.5 s, the camera never parks, the world behind
moves. Each helper puts its tweens on `tl` (seek-safe, seeded) and logs a sound cue with `cue(t, sfx, name)`. The carrier
publishes the list as `window.__cues` and a `#CUES` JSON block, `{version:1, cues:[{t, sfx, name}]}`: copy it to
./audio/cues.json and render it with kit/bin/score-synth.mjs (`music: false`). Targets: motion median >= 0.15, nothing
still for more than ~0.8 s before the end card, a big event (and usually a sound) every ~0.5 s.

## MOVE 16: smear (directional motion blur)
Blur along ONE axis on anything that moves fast: an SVG `feGaussianBlur` (`stdDeviation "60 0"` = x, `"0 60"` = y,
`edgeMode="duplicate"`) set as the element's filter for the move, peaking early and falling to 0. Cheap to render. Used by
whip, wipe and punch-ins. Cue: none (the move that uses it logs one).
```js
smear(node, t, 0.3, { axis: "x", amt: 80, peak: 0.5 });
```

## MOVE 17: whip (whip pan between scenes)
Old and new scene move as one strip: 0.16 s `power3.in` to the joint, then 0.3 s `expo.out` to rest, both smeared at 80px.
`axis: "y"` for a vertical whip ("in": "whip-up"). Use it between two photo scenes. Cue: `whoosh` at the start.
```js
whip(a, b, t, { dir: 1, axis: "x" });
```

## MOVE 18: speedRampPush (fast in, slow settle)
The camera rushes in: scale 1.6 to 1.14 in 0.15-0.25 s (`power4.out`, blur 6px to 0), then settles to ~1.04 over the rest of
the shot (`sine.inOut`) while drifting sideways (xPercent +4 to -4). For a frame-0 thumbnail start mid-push with `blur: 0`
and a 0.7 s `sine.out` ramp. Use it on every full-bleed photo. Cue: `impact` at the landing.
```js
speedRampPush(img, T, d, { from: 1.6, land: 1.14, end: 1.04, fast: 0.22, drift: 4 });
```

## MOVE 19: detailPunches (macro detail punch-ins)
2-3 hard cuts into tight crops of the SAME photo in about 1 s (step 0.34 s): `transformOrigin` = the detail ("x% y%"),
scale ~1.8 x 1.22 down to 1.8 with `expo.out`, alternating 80px sideways and 1.6deg roll, a 0.14 s smear on each, then a
pull back to 1. Pass the photo's `details` (the logo on the van, the trim on a shade) or `detailCrops(photo)` around the
focus. Cue: `whoosh-short` per punch.
```js
detailPunches(ph, T + 1.15, detailCrops(photo), { step: 0.34, scale: 1.8 });
```

## MOVE 20: flashHit (exposure flash on the beat)
A white layer to 0.7 in 0.05 s, decaying in 0.3 s (`power2.out`). On the hero landing, a number slam, a big beat. Keep
flashes >= 1 s apart (WCAG 2.3.1; flash-check). Cue: `impact`.
```js
flashHit(t, { peak: 0.7 });
```

## MOVE 21: shake (camera shake on impact)
A decaying handheld jolt on the scene's `.cam` layer: ~7 steps over 0.32 s, amplitude 16px and 0.8deg falling to 0, the
layer scaled 1.04 so edges never show. On landings and slams; 8px for a soft one (logo). Cue: none on its own.
```js
shake(sc.cam, t, { amp: 16, dur: 0.32 });
```

## MOVE 22: hit (the impact package)
flashHit + shake + one `impact` cue at the same frame: the hero word landing, the number slamming in, the pin landing
(`flash: false`). Cue: `impact`.
```js
hit(cam, T + 0.72, { name: "hero word lands" });
```

## MOVE 23: lightSweep (light sweep / lens flare)
A bright screen-blended band (`linear-gradient`, rotated ~16deg) crosses a photo, tile row, card or CTA pill in 0.6-0.9 s
(`power2.inOut`), clipped to its parent; `flare: true` adds a horizontal lens flare. Use it once per scene at most. Cue: none.
```js
lightSweep(ph.box, t, { span: W, h: 1180, dur: 0.9, flare: true });
```

## MOVE 24: lensWipe (circle / lens wipe)
The new scene opens as `clip-path: circle()` from a point (the pin, the subject) in 0.62 s (`expo.inOut`), scaling 1.25 to 1,
with an accent lens ring riding its edge; the old scene zooms 1.5x and blurs into it. "in": "lens" (centre) or "iris" (from
the last hero point). Cue: `whoosh`.
```js
lensWipe(a, b, t, { x: 540, y: 760 });
```

## MOVE 25: tilt3d (3D tilt / rotation)
A row of tiles or a card swings in perspective (`transformPerspective` 1600, rotationY ~-16 / rotationX ~8) and keeps
turning slowly back through 0 for the whole shot. Cards can also rise with `rotationX: 55` from the bottom edge. Cue: none.
```js
tilt3d(row, T, d, { rx: 8, ry: -16, to: 0.35 });
```

## MOVE 26: drift (parallax float)
After type lands it never parks: kicker, hero and lines float 20-40px over the shot (`ease: "none"`), so the frame keeps
moving under the camera. Cue: none.
```js
drift([kicker, hero, line], T + 0.3, d - 0.3, { x: -26, y: -14 });
```

## MOVE 27: rays (the world behind changes)
A 3000px `repeating-conic-gradient` sunburst behind the content, turning 30-80deg over the shot: brand tint on ink or the
accent panel, paper-2 on the end card. Keep it low contrast under type. Cue: none.
```js
rays(sc, T, d, { cx: 540, cy: 760, color: "color-mix(in srgb, var(--accent) 30%, transparent)", turn: 80 });
```

## MOVE 28: buildUp (riser into the reveal)
An accelerating push (`power3.in`, scale 1 to ~2) into the point the next scene opens from, ending exactly on the cut. Use
before the end card. Cue: `riser` at the arrival time (score-synth lands its peak there).
```js
buildUp(ground, T + 1.2, T + d, { scale: 2.2, origin: "540px 760px" });
```

## MOVE 29: zoom-through and motion-blurred wipe
zoom: the old scene rushes to 2.3x with blur(18px) in 0.24 s (`power3.in`), the new one lands from 1.6x in 0.42 s
(`expo.out`). wipe: the brand panel smears across (60px) while both scenes push 18-20% the same way. Cue: `whoosh`.

## MOVE 30: logo landing on the end card
The logo drops from y -90, scale 1.35 in 0.3 s (`power4.in`), a soft shake (8px) on landing, then bobs 8px to the end; the
CTA breathes, a light sweep crosses it, the arch photo keeps panning and the headline floats. Cue: `sub-drop`.
