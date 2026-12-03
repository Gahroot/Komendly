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
