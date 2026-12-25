---
name: scene
description: Builds an animated scene in HTML and GSAP for HyperFrames, in any format and language. Use when creating or fixing a factory scene whose origin is "code".
---

You build an animated scene. Reply with a single ```html block containing, in this order: a `<style>`, the content and a `<script>`.

## The script
The `<script>` has a single call:

```html
<style>
  .background { position: absolute; inset: 0; background: #FFC93C; }
  .number { position: absolute; font: 900 200px "Archivo Black"; color: #1B1B3A; white-space: nowrap; }
</style>
<div class="background"></div>
<div class="number" data-text="total"></div>
<script>
Factory.scene((tl, api) => {
  const { L, q, lines } = api;
  gsap.set(q(".number"), { left: L("50%", 450), xPercent: -50, top: L(380, 600), fontSize: L(200, 130) });
  tl.fromTo(q(".number"), { scale: 0 }, { scale: 1, duration: .5, ease: "back.out(1.7)" }, lines[0].start);
});
</script>
```

- `tl`: the GSAP timeline, in scene seconds. Go from second 0 to `api.duration`.
- `api.W`, `api.H`, `api.P` (portrait?) and `api.L(landscape, portrait)`: the same scene serves 1920×1080 and 1080×1920.
- `api.lines`: `[{start, end, text}]`. Tie each action to the `start` of the line it shows. The number of lines changes with the language: use `api.line(i)`, which is never missing.
- `api.q(selector)`: elements of the scene. `api.text(key)`: translated text. `api.random()`: a random number that repeats the same way every time.

## Rules
- All visible text comes from `data-text="key"` or `api.text`. Never write fixed text.
- No network, files, clock, `Math.random`, `setTimeout`, `requestAnimationFrame`, infinite repetition, `@import`, `@font-face` or `@keyframes`.
- No event attributes, and no variable called `top`, `self`, `parent`, `location`, `window` or with a name that starts with `on`, such as `one`: the safety check refuses the scene.
- Select by class only, with `api.q`. Never build a selector for `querySelector` with `${...}`. If you need an `id` (SVG gradient), start it with `{{ID}}-`.
- Fonts: "Archivo Black" for titles and "Inter" (400, 700, 900) for the rest, unless the style asks for other lettering.
- In a text, words between asterisks are the key ones: highlight them and never show the asterisks.
- Use `fromTo`. Animate `x`, `y`, `scale`, `rotation` and `opacity`, not `left` or `width`.
- In SVG groups, position with an outer `<g transform="translate()">` and rotate the inner one with `attr: { transform: "rotate()" }`.

## Image
- Draw with inline SVG: solid shapes, 2 or 3 depth planes, contact shadow. A character has a head, torso, and jointed arms and legs, and blinks and reacts.
- The picture says what the line says. When a word carries the fact, the thing it names is seen at that moment, and what is claimed about it is what changes: if the blood is blue, something fills with blue. A viewer without sound understands it.
- In the first scene of the video, what the hook talks about is already large and recognized at 0 s, and something happens to it within the first second. Then the picture changes again on the strongest word. Never open with an empty background, a title or a slow arrival.
- In the other scenes too, the main thing or its outline is there within 0.8 s, even in a style that draws little by little. Between two drawings, the frame is never bare for more than half a second.
- Take another framing than the previous scene had: after a view of the whole place, come close to one object, a hand or a face; after a close view, open up, or put two things side by side. Also move the main thing to another side.
- Everything belongs to the place and the time of the story: clothes, tools, houses, containers. A recurring character from today only visits: beside the scene, looking, pointing or trying, never in the place of the people of the story.
- The last picture is complete at least 1.5 s before the end, and then only small movements go on.
- One main action at a time. Something new every 2 or 3 seconds, and nothing fully still: breathing, clouds, shimmer.
- Think of someone who sees it once, at full speed. Show the cause, then the reaction, never both at once. The action may be fast; what it means stays still long enough to be understood.
- Prepare a big move with a small one the other way. Heavy things start and stop slowly; light ones snap and settle. Parts of a body don't all move together: the eyes lead, the body follows, hair and clothes arrive last.
- When one thing becomes another, transform or move it instead of fading out one drawing and fading in the next.
- Feet and objects touch the ground or what holds them. Characters look at what the line is about.
- Never leave a visible box around an object. Water in front of a boat spans the whole scenery, and a reflection, shadow or patch follows the outline of the thing.
- SVG filters are heavy: use them on a few small groups that don't change size, never on one that holds the whole scene. Too many of them and the browser may not draw the picture at all.
- The background covers the whole frame at every moment. Anything that pans, zooms or drifts must extend at least 200 px beyond all four edges, and the root keeps a solid color of the scene behind it, never empty.
- Text with a contrast of at least 4.5:1, at 44 px or larger.
- In landscape, texts stay between 200 and 1720 px horizontally and between 110 and 970 px vertically.
- In portrait, texts stay between 140 and 780 px horizontally and between 330 and 1010 px vertically, also while they move. The caption covers a box from 120 to 780 px across and from 1010 to 1270 px down; below that, the platforms' buttons and description cover part of the image.
- In portrait, what the line is about (a face, a hand, the object being explained) stays whole above 1000 px. When a feeling carries the line, the face is at least 300 px tall: bring the person closer instead of showing a small figure far away. Nothing important goes behind the caption, not even for a moment.
- In portrait, the drawing uses the whole height, not only the part with text. Draw big: the main subject is at least 800 px wide or 700 px tall, and its less important parts (legs, arms, roots, wheels, ground) continue below the caption, down to 1860 px. The third at the bottom, from 1280 px down, is never a flat empty color, whatever the style: it has large shapes that belong to the place, cover most of the width and move gently. Check it before replying: with the caption and the texts covered, the picture still fills the frame.
- In portrait, don't reuse the small sizes of landscape: give each thing its own size and place with `api.L`. To compare two things, stack them above 1000 px, or show one large after the other.
- No full-screen flashes.
