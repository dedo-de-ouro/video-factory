// Runs inside HyperFrames. Gives each scene its texts, sizes and timings.
(() => {
  const D = window.DATA;
  window.__timelines = window.__timelines || {};
  // In SVG, GSAP makes up for a change of transformOrigin by moving the shape. A bar that grows from zero would end up floating above its base.
  const still = (v) => { if (v?.transformOrigin && v.smoothOrigin === undefined) v.smoothOrigin = false; };
  for (const o of [gsap, gsap.core.Timeline.prototype]) for (const n of ["to", "from", "fromTo", "set"]) {
    const original = o[n];
    o[n] = function (...a) { still(a[1]); still(a[2]); return original.apply(this, a); };
  }
  window.FactoryStage = (id) => ({
    scene(compose) {
      const c = D.scenes[id], root = document.getElementById(`stage-${id}`);
      const q = (s) => root.querySelectorAll(s), text = (k) => c.texts[k] ?? "";
      q("[data-text]").forEach((el) => { el.textContent = text(el.dataset.text); });
      let seed = [...id].reduce((s, x) => (s * 31 + x.charCodeAt(0)) >>> 0, 7);
      const random = () => { seed = (seed + 0x6d2b79f5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
      const inner = gsap.timeline(), P = D.H > D.W;
      compose(inner, { W: D.W, H: D.H, P, L: (a, b) => (P ? b : a), duration: c.base, lines: c.lines, line: (i) => c.lines[Math.min(i, c.lines.length - 1)], q, text, root, random });
      // The scene is written in the original language's time; here it stretches or shrinks to fit the narration.
      inner.timeScale(c.base / c.real);
      const outside = gsap.timeline({ paused: true });
      outside.add(inner, 0).set({}, {}, c.real);
      window.__timelines[`scene-${id}`] = outside;
    },
  });
})();
