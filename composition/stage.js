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
  // Lettering by hand. The factory sets it, so that the words are equally large in every scene, whoever drew it.
  // Widths of the Patrick Hand letters, in hundredths of the size. Measuring in the page would depend on when the font loads.
  const WIDTHS = Object.fromEntries(Object.entries({ 16: "'", 20: ",", 21: ".", 22: "`i", 23: " :;", 24: "Ij", 25: "!", 27: "l", 30: '"[]', 33: "(}", 34: "t{", 36: ")1f", 37: "9?JL^", 38: "4F", 39: "acdrs", 40: "*-6<>eouv", 41: "b", 42: "/5\\hky", 43: "8pz", 44: "EY", 45: "03Rgnx", 46: "#Sqw", 47: "2HT", 48: "+DGP", 49: "A", 50: "7", 51: "$BZ", 52: "K", 53: "&N~", 55: "@CU", 56: "OV", 60: "MX", 62: "W", 64: "%", 66: "Q", 68: "m" }).flatMap(([w, s]) => [...s].map((x) => [x, w / 100])));
  const widthOf = (s) => [...s.normalize("NFD").replace(/[\u0300-\u036f]/g, "")].reduce((t, x) => t + (WIDTHS[x] ?? 1), 0);
  /** "Water left *rich mud*" becomes words that know if they are key words, and then the lines that make the smallest letters as large as possible. */
  function linesOf(s, box, GAP) {
    const words = s.replace(/\*([.,:;!?…]+)/g, "$1*").split("*").flatMap((x, i) => x.trim().split(/\s+/).filter(Boolean).map((text) => ({ text, key: i % 2 === 1 }))), n = words.length;
    let best = null;
    for (let cuts = 0; n && cuts < 2 ** Math.min(n - 1, 12); cuts++) {
      const lines = [[]];
      words.forEach((w, i) => { lines.at(-1).push(w); if (cuts >> i & 1 && i < n - 1) lines.push([]); });
      if (lines.length > 4) continue;
      const l = lines.map((w) => ({ words: w, key: w.some((x) => x.key), size: Math.min(290, box.w / widthOf(w.map((x) => x.text).join(" "))) }));
      // The key words are never smaller than the rest.
      const biggest = Math.min(...l.filter((x) => x.key).map((x) => x.size));
      for (const x of l) if (!x.key) x.size = Math.min(x.size, biggest);
      const k = Math.min(1, box.h / l.reduce((t, x) => t + x.size * GAP, 0)), smallest = Math.min(...l.map((x) => x.size)) * k;
      if (!best || smallest > best.smallest + .5) best = { smallest, lines: l };
    }
    return best?.lines ?? [];
  }
  function write(tl, root, s, start, end, { color = "#F3F1E7", key = "#F6D77A", line = "#F2A7A0" } = {}) {
    // Portrait: clear of the buttons and descriptions of the platforms. Drawings from before the two layouts keep the place they were made for.
    const PLACES = D.H > D.W ? { above: { x: 540, y: 160, w: 920, h: 420 }, below: { x: 500, y: 905, w: 840, h: 460 }, before: { x: 490, y: 770, w: 800, h: 470 } } : { above: { x: 530, y: 220, w: 660, h: 640 }, before: { x: 1390, y: 220, w: 660, h: 640 } };
    const GAP = 1.04, box = PLACES[D.scenes[root.id.slice(6)].words] ?? PLACES.before, lines = linesOf(s, box, GAP);
    if (!lines.length) return;
    const total = lines.reduce((t, l) => t + l.size * GAP, 0), k = Math.min(1, box.h / total), all = [];
    let y = box.y + (box.h - total * k) / 2;
    for (const l of lines) {
      const size = l.size * k, el = document.createElement("div"); el.dataset.layoutAllowSafeZone = "";
      el.style.cssText = `position:absolute;left:${box.x}px;top:${y}px;transform:translateX(-50%);font:400 ${size}px/${GAP} "Patrick Hand","Inter";color:${color};white-space:pre`;
      const letters = [], marks = []; let part = el;
      l.words.forEach((w, i) => {
        const before = l.words[i - 1], letter = (x, to) => { const e = document.createElement("span"); e.textContent = x; to.append(e); letters.push(e); };
        // Neighboring key words share one part, so the line under them is one too.
        if (w.key && !before?.key) { if (i) letter(" ", el); part = document.createElement("span"); part.style.cssText = `position:relative;display:inline-block;color:${key}`; el.append(part); marks.push(part); }
        else { if (!w.key) part = el; if (i) letter(" ", part); }
        for (const x of w.text) letter(x, part);
      });
      root.append(el); all.push({ el, letters, marks }); y += size * GAP;
    }
    const count = all.reduce((t, l) => t + l.letters.length, 0), each = Math.min(.035, Math.max(.4, (end - start) * .3) / count);
    let at = start;
    for (const l of all) {
      tl.fromTo(l.letters, { opacity: 0 }, { opacity: 1, duration: .08, stagger: each, ease: "none" }, at); at += l.letters.length * each;
      for (const mark of l.marks) {
        const u = document.createElement("div"); u.style.cssText = `position:absolute;left:0;right:0;bottom:-6px;height:9px;border-radius:9px;background:${line};transform-origin:0 50%`; mark.append(u);
        tl.fromTo(u, { scaleX: 0, rotation: -.6 }, { scaleX: 1, rotation: -.6, duration: .3, ease: "power1.inOut" }, at);
      }
    }
    if (end < D.scenes[root.id.slice(6)].base - .05) tl.fromTo(all.map((l) => l.el), { opacity: 1 }, { opacity: 0, duration: .25, ease: "none", immediateRender: false }, Math.max(at + .3, end - .25));
  }
  /** The camera falls into one point of a scene. The next one is born there, small, and grows until it fills the screen. */
  window.FactoryDive = (tl, from, to, at, x, y, after) => {
    const { W, H } = D, S = 16, BEFORE = .45, k = 1 / S, FPS = 60, n = Math.round((BEFORE + after) * FPS);
    // The point that stays still while the picture grows.
    const px = (x - W * k / 2) / (1 - k), py = (y - H * k / 2) / (1 - k), ease = gsap.parseEase("power2.inOut");
    const view = (i, z) => { const s = S ** ease(Math.min(1, i / n)) * z; return { scale: s, x: px * (1 - s), y: py * (1 - s) }; };
    gsap.set([from, to], { transformOrigin: "0 0" });
    for (let i = 0; i < n; i++) {
      const t = at - BEFORE + i / FPS, o = { duration: 1 / FPS, ease: "none", immediateRender: false };
      tl.fromTo(from, view(i, 1), { ...view(i + 1, 1), ...o }, t);
      if (t >= at - 1e-6) tl.fromTo(to, view(i, k), { ...view(i + 1, k), ...o }, t);
    }
    tl.set(to, { scale: 1, x: 0, y: 0 }, at + after);
    tl.fromTo(to, { opacity: 0 }, { opacity: 1, duration: .1, ease: "none", immediateRender: false }, at);
  };
  window.FactoryStage = (id) => ({
    /** Opens the frame of a drawing over the globe, and closes it before the next place. */
    panel(opens) {
      const card = document.getElementById(`stage-${id}`).querySelectorAll(".factory-card"), c = D.scenes[id], tl = window.__timelines[`scene-${id}`], at = opens * c.real / c.base;
      tl.fromTo(card, { opacity: 0, y: 180, scale: .9 }, { opacity: 1, y: 0, scale: 1, duration: .55, ease: "back.out(1.3)" }, at);
      if (c.leaves) tl.fromTo(card, { opacity: 1, y: 0 }, { opacity: 0, y: 60, duration: .25, ease: "power1.in", immediateRender: false }, c.real - .25);
    },
    scene(compose) {
      const c = D.scenes[id], root = document.getElementById(`stage-${id}`);
      const q = (s) => root.querySelectorAll(s), text = (k) => c.texts[k] ?? "";
      q("[data-text]").forEach((el) => { el.textContent = text(el.dataset.text); });
      let seed = [...id].reduce((s, x) => (s * 31 + x.charCodeAt(0)) >>> 0, 7);
      const random = () => { seed = (seed + 0x6d2b79f5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
      const inner = gsap.timeline(), W = c.W ?? D.W, H = c.H ?? D.H, P = H > W;
      compose(inner, { W, H, P, L: (a, b) => (P ? b : a), duration: c.base, lines: c.lines, line: (i) => c.lines[Math.min(i, c.lines.length - 1)], q, text, root, random, write: (key, start, end = c.base, colors) => write(inner, root, text(key), start, end, colors) });
      // The scene is written in the original language's time; here it stretches or shrinks to fit the narration.
      inner.timeScale(c.base / c.real);
      const outside = gsap.timeline({ paused: true });
      outside.add(inner, 0).set({}, {}, c.real);
      window.__timelines[`scene-${id}`] = outside;
    },
  });
})();
