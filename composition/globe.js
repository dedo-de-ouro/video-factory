// Runs inside HyperFrames. Draws the globe, the highlighted countries, the numbers and the words of the whole video on one canvas.
// Everything depends only on the time, so any frame can be drawn at any moment and in any order.
window.FactoryGlobe = () => {
  const G = window.GLOBE, { W, H, stops } = G, P = H > W, root = document.getElementById("stage-factory-globe"), canvas = root.querySelector("canvas"), g = canvas.getContext("2d"), earth = root.querySelector("img");
  const RAD = Math.PI / 180, clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v)), mix = (a, b, k) => a + (b - a) * k, at = (t, start, d) => (d > 0 ? clamp((t - start) / d) : t >= start ? 1 : 0);
  const inOut = (k) => (k < .5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2), out = (k) => 1 - (1 - k) ** 3, back = (k) => 1 + 2.2 * (k - 1) ** 3 + 1.2 * (k - 1) ** 2;
  let seed = 7; const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const stars = Array.from({ length: 420 }, () => [random() * W, random() * H, .4 + random() ** 3 * 2.4, random()]);
  const gradient = (x0, y0, x1, y1, ...colors) => { const s = g.createLinearGradient(x0, y0, x1, y1); colors.forEach(([k, c]) => s.addColorStop(k, c)); return s; };
  const GOLD = [[0, "#FFE27A"], [1, "#FFB300"]], WHITE = [[0, "#FFFFFF"], [1, "#DCE7F7"]];

  // ---------- The sphere ----------
  const SPHERE = `precision highp float;uniform sampler2D earth,mask;uniform vec3 cam;uniform vec3 pos;uniform vec2 res;
const float P=3.14159265;
vec2 uvOf(vec3 n){return vec2(atan(n.x,n.z)/(2.*P)+.5,.5-asin(clamp(n.y,-1.,1.))/P);}
void main(){vec2 f=vec2(gl_FragCoord.x,res.y-gl_FragCoord.y);vec2 q=(f-pos.xy)/pos.z;q.y=-q.y;float d=length(q);vec3 L=normalize(vec3(-.55,.62,.62));
float px=1./pos.z;vec3 atm=vec3(.22,.55,1.);
float lit=.35+.65*clamp(dot(normalize(vec3(q,.25)),L)*.8+.45,0.,1.);
vec3 col=vec3(0.);float a=0.;
if(d>1.-px){float h=(d-1.);float glow=exp(-h*16.)*.85+exp(-h*4.5)*.28;col=atm*glow*lit;a=clamp(glow*lit,0.,1.);}
if(d<1.){float z=sqrt(1.-d*d);vec3 n=vec3(q,z);
float s=sin(cam.y),c=cos(cam.y);vec3 m=vec3(n.x,n.y*c+n.z*s,n.z*c-n.y*s);float sl=sin(cam.x),k=cos(cam.x);vec3 w=vec3(m.x*k+m.z*sl,m.y,m.z*k-m.x*sl);
vec2 uv=uvOf(w);vec3 e=texture2D(earth,uv).rgb;float edge=clamp(.5*1304./pos.z,.1,.5);float land=smoothstep(.5-edge,.5+edge,texture2D(mask,uv).r);
vec2 t=vec2(1.2/5400.,1.2/2700.);float l0=dot(texture2D(earth,uv-t).rgb,vec3(.33)),l1=dot(texture2D(earth,uv+t).rgb,vec3(.33));float rel=clamp((l1-l0)*3.2,-.32,.32)*clamp(1500./pos.z,.35,1.);
float lum=dot(e,vec3(.3,.5,.2));float dry=smoothstep(.0,.16,e.r-e.b)*smoothstep(.18,.62,lum);float ice=smoothstep(.62,.9,min(e.r,e.b));
vec3 gr=mix(vec3(.10,.30,.17),vec3(.36,.60,.30),smoothstep(.08,.42,lum));vec3 ld=mix(gr,mix(vec3(.62,.52,.28),vec3(.93,.80,.52),smoothstep(.3,.8,lum)),dry*.85);ld=mix(ld,vec3(.92,.96,1.),ice);ld*=1.+rel*1.5;
float near=texture2D(mask,uv,5.).r;vec3 sea=mix(vec3(.012,.07,.19),vec3(.03,.24,.46),smoothstep(.0,.30,lum*1.4));sea=mix(sea,vec3(.06,.46,.62),smoothstep(.05,.6,near)*.55);
float df=clamp(dot(n,L),0.,1.);float day=.36+.92*smoothstep(-.1,.95,dot(n,L));vec3 b=mix(sea,ld,land)*day;
vec3 hv=normalize(L+vec3(0.,0.,1.));b+=(1.-land)*pow(max(dot(n,hv),0.),46.)*vec3(.35,.5,.6)*.55;
float fr=pow(1.-z,2.6);b=mix(b,atm*1.15*lit,fr*.78);
float e2=smoothstep(1.,1.-2.*px,d);col=mix(col,b,e2);a=mix(a,1.,e2);}
gl_FragColor=vec4(col,a);}`;
  let gl, U = {};
  /** False until the picture of the Earth has loaded. */
  function prepare() {
    if (gl) return true;
    if (!earth.complete || !earth.naturalWidth) return false;
    const mask = document.createElement("canvas"); mask.width = 8192; mask.height = 4096;
    const m = mask.getContext("2d"); m.fillStyle = "#000"; m.fillRect(0, 0, 8192, 4096); m.fillStyle = m.strokeStyle = "#fff";
    for (const c of G.map) for (const p of c.p) { m.beginPath(); for (const r of p) r.forEach((q, i) => m[i ? "lineTo" : "moveTo"]((q[0] + 180) / 360 * 8192, (90 - q[1]) / 180 * 4096)); m.fill("evenodd"); m.stroke(); }
    const c = document.createElement("canvas"); c.width = W; c.height = H;
    gl = c.getContext("webgl", { preserveDrawingBuffer: true, antialias: false });
    if (!gl) throw new Error("This browser can't draw the globe: WebGL is off.");
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}"], [gl.FRAGMENT_SHADER, SPHERE]]) { const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); gl.attachShader(program, s); }
    gl.linkProgram(program); gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const p = gl.getAttribLocation(program, "p"); gl.enableVertexAttribArray(p); gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
    U = Object.fromEntries(["earth", "mask", "cam", "pos", "res"].map((k) => [k, gl.getUniformLocation(program, k)]));
    [["earth", earth], ["mask", mask]].forEach(([name, picture], i) => {
      gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, picture);
      for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, i ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR); if (i) gl.generateMipmap(gl.TEXTURE_2D);
      gl.uniform1i(U[name], i);
    });
    gl.uniform2f(U.res, W, H);
    return true;
  }

  // ---------- The camera ----------
  const vector = (p) => [Math.cos(p.lat * RAD) * Math.cos(p.lon * RAD), Math.cos(p.lat * RAD) * Math.sin(p.lon * RAD), Math.sin(p.lat * RAD)];
  /** Follows the shortest way over the sphere, and rises on the way when the places are far apart. */
  function between(a, b, k) {
    const u = vector(a), v = vector(b), angle = Math.acos(clamp(u[0] * v[0] + u[1] * v[1] + u[2] * v[2], -1, 1)), s = Math.sin(angle), e = inOut(k), w = s < 1e-4 ? v : u.map((x, i) => (Math.sin((1 - e) * angle) * x + Math.sin(e * angle) * v[i]) / s);
    const far = clamp(angle / RAD / 50), r = Math.exp(mix(Math.log(a.r), Math.log(b.r), e)), high = Math.min(r, 620);
    return { lon: Math.atan2(w[1], w[0]) / RAD, lat: Math.asin(clamp(w[2], -1, 1)) / RAD, r: mix(r, high, Math.sin(Math.PI * e) * far * .8), x: mix(a.x, b.x, e), y: mix(a.y, b.y, e) };
  }
  const first = stops[0] && { ...stops[0].base, lon: stops[0].base.lon + 58, lat: clamp(stops[0].base.lat + 18, -60, 60), r: P ? 500 : 400 };
  const poseIn = (i, t) => {
    if (i && stops[i].panel && !stops[i].travel) return between(stops[i - 1].panel ?? stops[i - 1].base, stops[i].panel, at(t - stops[i].start, 0, 1.1));
    const s = stops[i], u = t - s.start, before = i ? stops[i - 1].panel ?? stops[i - 1].base : first, c = between(before, s.base, at(u, 0, s.travel || .8));
    return s.panel ? between(c, s.panel, at(u, s.opens, 1.1)) : c;
  };
  const now = (t) => { let i = 0; while (i < stops.length - 1 && t >= stops[i + 1].start) i++; return i; };
  const project = (lon, lat, c, up = 1) => { const l = (lon - c.lon) * RAD, p = lat * RAD, q = c.lat * RAD, x = Math.cos(p) * Math.sin(l), y = Math.cos(q) * Math.sin(p) - Math.sin(q) * Math.cos(p) * Math.cos(l), z = Math.sin(q) * Math.sin(p) + Math.cos(q) * Math.cos(p) * Math.cos(l), h = z < 0 ? 1 / (Math.hypot(x, y) || 1) : 1; return [c.x + x * h * c.r * up, c.y - y * h * c.r * up, z]; };

  // ---------- Countries ----------
  function borders(c) {
    g.beginPath();
    const step = c.r < 900 ? 2 : 1;
    for (const w of G.map) for (const p of w.p) for (const r of p) { let on = false; for (let i = 0; i < r.length; i += step) { const q = project(r[i][0], r[i][1], c); if (q[2] < .06) { on = false; continue; } g[on ? "lineTo" : "moveTo"](q[0], q[1]); on = true; } }
    g.strokeStyle = "rgba(225,250,235,.42)"; g.lineWidth = clamp(c.r / 900, .7, 2); g.stroke();
  }
  function trace(polygons, c, up) { g.beginPath(); for (const p of polygons) for (const r of p) { const q = r.map((x) => project(x[0], x[1], c, up)); if (q.every((x) => x[2] < 0)) continue; q.forEach((x, i) => g[i ? "lineTo" : "moveTo"](x[0], x[1])); g.closePath(); } }
  /** The countries leave the map as a golden plate. */
  function plate(s, c, k, shine) {
    const polygons = G.map.filter((w) => w.c.some((x) => s.countries.includes(x))).flatMap((w) => w.p), h = .028 * k * Math.min(1, 1500 / c.r), size = 300;
    if (!polygons.length || k <= 0) return h;
    g.save(); g.globalAlpha = clamp(k * 3);
    g.save(); g.shadowColor = "rgba(0,0,0,.65)"; g.shadowBlur = 50; g.shadowOffsetX = 18; g.shadowOffsetY = 30; trace(polygons, c, 1); g.fillStyle = "#5A3500"; g.fill(); g.restore();
    for (let i = 0; i < 14; i++) { trace(polygons, c, 1 + h * i / 14); g.fillStyle = `rgb(${120 + i * 4},${72 + i * 3},${8 + i})`; g.fill(); }
    trace(polygons, c, 1 + h); g.fillStyle = gradient(c.x - size, c.y - size, c.x + size, c.y + size, [0, "#FFE58A"], [.55, "#F5B826"], [1, "#D98A10"]); g.fill();
    if (shine > 0 && shine < 1) { g.save(); g.clip(); const x = mix(-300, W + 300, shine); g.fillStyle = gradient(x, 0, x + 230, 110, [0, "rgba(255,255,255,0)"], [.5, "rgba(255,255,255,.65)"], [1, "rgba(255,255,255,0)"]); g.fillRect(0, 0, W, H); g.restore(); }
    trace(polygons, c, 1 + h); g.strokeStyle = "#FFF4C8"; g.lineWidth = 4; g.lineJoin = "round"; g.stroke(); g.restore();
    return h;
  }
  function pin(s, c, h, u) {
    const k = clamp(u / .4), p = project(s.lon, s.lat, c, 1 + h);
    if (u <= 0 || p[2] < .1) return;
    for (let i = 0; i < 3; i++) { const q = (u * .55 + i / 3) % 1; g.strokeStyle = `rgba(255,255,255,${(1 - q) * .9 * k})`; g.lineWidth = 5 * (1 - q) + 1; g.beginPath(); g.ellipse(p[0], p[1], q * 120, q * 82, 0, 0, 7); g.stroke(); }
    g.save(); g.translate(p[0], p[1] - (1 - out(k)) * 260); g.globalAlpha = k; g.shadowColor = "rgba(0,0,0,.5)"; g.shadowBlur = 16; g.shadowOffsetY = 8; g.fillStyle = "#E5383B";
    g.beginPath(); g.arc(0, -74, 34, Math.PI * .82, Math.PI * 2.18); g.quadraticCurveTo(20, -34, 0, 0); g.quadraticCurveTo(-20, -34, -32, -55); g.fill(); g.shadowColor = "transparent"; g.fillStyle = "#fff"; g.beginPath(); g.arc(0, -74, 14, 0, 7); g.fill(); g.restore();
  }

  // ---------- Words ----------
  const FONT = '"Archivo Black","Inter",sans-serif', fit = (s, size, room, font) => { g.font = font(size); const w = g.measureText(s).width; if (w > room) g.font = font(size = Math.floor(size * room / w)); return size; };
  const bare = (s) => s.toLocaleLowerCase(G.language).replace(/[^\p{L}\p{N}]/gu, ""), spaced = !/^(ja|zh|th)/.test(G.language), glue = spaced ? " " : "";
  const tokens = (s) => { if (spaced) return s.split(/\s+/).filter(Boolean); const l = []; for (const { segment, isWordLike } of new Intl.Segmenter(G.language, { granularity: "word" }).segment(s)) if (isWordLike || !l.length) l.push(segment); else l[l.length - 1] += segment; return l; };
  /** Each sentence becomes groups of a few words, shown while they are spoken. */
  const groups = stops.flatMap((s) => {
    const keys = new Set((s.texts.keys ?? "").split(/[,、，;]/).flatMap((x) => tokens(x)).map(bare).filter((x) => x.length > 2 || !spaced || /\d/.test(x)));
    return s.lines.flatMap((l) => {
      const list = [[]], size = (w) => w.join(glue).length, most = spaced ? 22 : 11;
      for (const w of tokens(l.text)) { const last = list.at(-1); if (last.length && (size([...last, w]) > most || last.length === 4 || /[.,:;!?…、。！？]$/.test(last.at(-1)))) list.push([w]); else last.push(w); }
      // One short word alone would flash by.
      if (list.length > 1 && size(list.at(-1)) < 5 && !/[.!?…]$/.test(list.at(-2).at(-1))) { const w = list.pop(); list.at(-1).push(...w); }
      const total = list.reduce((n, w) => n + size(w) + 2, 0); let from = l.start;
      return list.map((w) => { const start = from; from += (l.end - l.start) * (size(w) + 2) / total; return { start, end: from, words: w.map((x) => ({ text: x.replace(/[.,;:。、，]+$/, ""), key: keys.has(bare(x)) })) }; });
    }).map((x, i, all) => ({ ...x, end: Math.min(s.end, Math.max(x.end, Math.min(all[i + 1]?.start ?? s.end, x.end + .6))) }));
  });
  function words(t) {
    const w = groups.find((x) => t >= x.start && t < x.end); if (!w) return;
    const SIZE = P ? 112 : 88, room = P ? 830 : 1500, font = (s) => `${s}px ${FONT}`; g.font = font(SIZE);
    const wide = (l) => g.measureText(l.map((x) => x.text).join(glue)).width, cuts = w.words.slice(1).map((_, i) => [w.words.slice(0, i + 1), w.words.slice(i + 1)]);
    const rows = wide(w.words) <= room || !cuts.length ? [w.words] : cuts.reduce((a, b) => (Math.max(...b.map(wide)) < Math.max(...a.map(wide)) ? b : a)), size = Math.min(SIZE, Math.floor(SIZE * room / Math.max(...rows.map(wide))));
    const k = mix(.82, 1, back(at(t, w.start, .22))); g.save(); g.translate(W / 2, P ? 1300 : 960); g.scale(k, k); g.globalAlpha = at(t, w.start, .08); g.font = font(size); g.lineJoin = "round"; g.textAlign = "left";
    for (const front of [false, true]) rows.forEach((row, i) => {
      const y = P ? (i - (rows.length - 1) / 2) * SIZE * 1.05 + size * .3 : (i - rows.length + 1) * SIZE * 1.05 + size * .3, gap = spaced ? g.measureText(" ").width : 0; let x = -row.reduce((n, v) => n + g.measureText(v.text).width + gap, -gap) / 2;
      for (const v of row) {
        if (front) { g.shadowColor = "transparent"; g.fillStyle = gradient(0, y - size * .75, 0, y + size * .1, ...(v.key ? GOLD : WHITE)); g.fillText(v.text, x, y); }
        else { g.strokeStyle = "#03081a"; g.lineWidth = size * .23; g.shadowColor = "rgba(0,0,0,.55)"; g.shadowBlur = 26; g.shadowOffsetY = 10; g.strokeText(v.text, x, y); }
        x += g.measureText(v.text).width + gap;
      }
    });
    g.restore();
  }
  function tag(s, t, again) {
    const label = (s.texts.tag ?? "").toLocaleUpperCase(G.language), k = again ? 1 : out(at(t, s.start + .15, .45)); if (!label) return;
    const font = (z) => `700 ${z}px "Inter",sans-serif`; g.save(); g.letterSpacing = "4px"; fit(label, P ? 38 : 34, P ? 760 : 900, font); const w = g.measureText(label).width + 76;
    g.globalAlpha = k; g.translate(W / 2, (P ? 245 : 62) - (1 - k) * 50); g.fillStyle = "rgba(10,24,54,.88)"; g.beginPath(); g.roundRect(-w / 2, -42, w, 84, 42); g.fill(); g.strokeStyle = "rgba(150,195,255,.45)"; g.lineWidth = 2; g.stroke();
    g.fillStyle = "#fff"; g.textAlign = "left"; g.fillText(label, -w / 2 + 40, 13); g.fillStyle = "#FFC42E"; g.beginPath(); g.roundRect(-w / 2 + 44, 33, (w - 88) * (again ? 1 : out(at(t, s.start + .4, .7))), 5, 3); g.fill(); g.restore();
  }
  /** Counts up only when the text holds one plain number, and keeps its separators. */
  function counted(text, k) {
    const found = text.match(/\d[\d.,\u00a0\u202f ]*\d|\d/); if (!found || /[.,]\d{1,2}$/.test(found[0]) || k >= 1) return text;
    const digits = found[0].replace(/\D/g, ""), v = String(Math.round(Number(digits) * k)).padStart(1, "0"), mark = found[0].match(/\D/)?.[0] ?? "";
    return text.replace(found[0], mark ? v.replace(/\B(?=(\d{3})+$)/g, mark) : v);
  }
  function number(s, t, last) {
    const u = t - s.start - s.opens, k = Math.min(at(u, 0, .5), last ? 1 : 1 - at(t, s.end - .25, .25)); if (u <= 0 || k <= 0) return;
    const { number: value = "", unit = "", from = "", to = "" } = s.texts, line = Boolean(from && to), w = 860, h = line ? 350 : 270, [x, y] = P ? [110, 1130 - h] : [110, 470 - h / 2], z = mix(.86, 1, back(k));
    g.save(); g.globalAlpha = clamp(k * 1.6); g.translate(x + w / 2, y + h / 2 + (1 - back(k)) * 200); g.scale(z, z); g.translate(-w / 2, -h / 2);
    g.shadowColor = "rgba(0,0,0,.6)"; g.shadowBlur = 60; g.shadowOffsetY = 26; g.fillStyle = gradient(0, 0, 0, h, [0, "#13264A"], [1, "#081229"]); g.beginPath(); g.roundRect(0, 0, w, h, 44); g.fill(); g.shadowColor = "transparent";
    g.strokeStyle = gradient(0, 0, w, h, [0, "rgba(140,190,255,.9)"], [.5, "rgba(90,130,200,.25)"], [1, "rgba(255,200,60,.8)"]); g.lineWidth = 3; g.stroke();
    const base = 190, big = (v) => `${v}px ${FONT}`, ratio = .42; g.font = big(178); const whole = g.measureText(value).width; g.font = big(178 * ratio); const side = unit ? g.measureText(unit).width + 24 : 0, scale = Math.min(1, 760 / (whole + side)), size = 178 * scale, left = (w - (whole + side) * scale) / 2;
    g.textAlign = "right"; g.font = big(size); g.fillStyle = gradient(0, 50, 0, 200, ...GOLD); g.fillText(counted(value, out(at(u, .2, 1.1))), left + whole * scale, base); g.textAlign = "left"; g.font = big(size * ratio); g.fillStyle = "#fff"; if (unit) g.fillText(unit, left + (whole + 24) * scale, base);
    if (line) {
      const a = 70, b = 790, f = out(at(u, .6, 1.4)); g.fillStyle = "rgba(255,255,255,.16)"; g.beginPath(); g.roundRect(a, 242, b - a, 14, 7); g.fill(); g.fillStyle = gradient(a, 0, b, 0, [0, "#FFB300"], [1, "#FFE68C"]); g.beginPath(); g.roundRect(a, 242, (b - a) * f, 14, 7); g.fill();
      g.fillStyle = "#fff"; for (const v of [a, a + (b - a) * f]) { g.beginPath(); g.arc(v, 249, 17, 0, 7); g.fill(); }
      const font = (v) => `700 ${v}px "Inter",sans-serif`; g.fillStyle = "#DCE9FF"; fit(from, 40, 350, font); g.fillText(from, a - 14, 316); g.globalAlpha *= at(u, 1.6, .3); g.textAlign = "right"; fit(to, 40, 350, font); g.fillText(to, b + 14, 316);
    }
    g.restore();
  }

  // ---------- One frame ----------
  let current = 0;
  function draw(t) {
    current = t; g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1;
    const sky = g.createRadialGradient(W * .28, H * .16, 50, W / 2, H * .47, H * .8); sky.addColorStop(0, "#0B1D44"); sky.addColorStop(.5, "#050D22"); sky.addColorStop(1, "#01030A"); g.fillStyle = sky; g.fillRect(0, 0, W, H);
    if (!stops.length || !prepare()) return;
    const i = now(t), s = stops[i], before = stops[i - 1], c = poseIn(i, t); c.lon -= t * .1; c.r *= 1 + (t - s.start) * .004;
    for (const x of stars) { g.globalAlpha = .35 + .6 * Math.abs(Math.sin(x[3] * 9 + t * (.5 + x[3]))); g.fillStyle = x[3] > .8 ? "#FFE9B8" : "#DCEBFF"; g.beginPath(); g.arc((((x[0] + c.lon * 2) % W) + W) % W, x[1], x[2], 0, 7); g.fill(); } g.globalAlpha = 1;
    gl.uniform3f(U.cam, c.lon * RAD, c.lat * RAD, 0); gl.uniform3f(U.pos, c.x, c.y, c.r); gl.drawArrays(gl.TRIANGLES, 0, 3); g.drawImage(gl.canvas, 0, 0);
    borders(c);
    const stay = before && before.countries.join() === s.countries.join(), arrives = s.start + s.travel * .82;
    if (before && !stay) plate(before, c, 1 - at(t, s.start, .35), 0);
    const h = plate(s, c, stay ? 1 : back(at(t, arrives, .7)) * at(t, arrives, .12), stay ? 0 : at(t, arrives + .5, 1.1));
    if (s.pin) pin(s, c, s.countries.length ? h : 0, before?.pin && stay && before.lon === s.lon && before.lat === s.lat ? t - s.start + 2 : t - arrives - .45);
    g.fillStyle = gradient(0, H * .55, 0, H, [0, "rgba(1,4,14,0)"], [.35, "rgba(1,4,14,.34)"], [1, "rgba(1,4,14,.55)"]); g.fillRect(0, H * .55, W, H); g.fillStyle = gradient(0, 0, 0, H * .22, [0, "rgba(1,4,14,.8)"], [1, "rgba(1,4,14,0)"]); g.fillRect(0, 0, W, H * .22);
    tag(s, t, before && before.texts.tag === s.texts.tag);
    if (s.kind === "number") number(s, t, i === stops.length - 1);
    words(t);
  }
  // A setter is called at every seek, even when the engine silences the callbacks.
  const time = { get at() { return current; }, set at(t) { draw(t); } }, tl = gsap.timeline({ paused: true });
  tl.fromTo(time, { at: 0 }, { at: G.duration, duration: G.duration, ease: "none" }, 0);
  window.__timelines["factory-globe"] = tl; draw(0);
  earth.addEventListener("load", () => draw(current)); document.fonts.ready.then(() => draw(current)); for (const f of ['90px "Archivo Black"', '700 40px "Inter"']) document.fonts.load(f).then(() => draw(current)).catch(() => {});
};
