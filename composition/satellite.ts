// The trip from space down to a place: a globe, then maps that get closer and closer, with the country, the rivers and the region marked.
// Pictures: NASA Blue Marble. Borders and rivers: Natural Earth. Both are in the public domain.
import fs from "node:fs";
import path from "node:path";
import { dataFolder, readJson, save } from "../core/config.ts";
import { execute, ffmpeg } from "../core/process.ts";
import type { Format, Place } from "../core/types.ts";
import { inBatches } from "../core/voice.ts";

type Point = [number, number];
type Feature = { properties: Record<string, string | number | null>; geometry: { type: string; coordinates: unknown } };
const NASA = "https://gibs.earthdata.nasa.gov", BORDERS = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson";
const RAD = Math.PI / 180, EARTH = 6_371_000, RADIUS = 1500, GLOBE = 3100, TILE = 256;
/** The satellite pictures stop at this zoom. Closer than CLOSEST meters per pixel they would look blurry. */
const LAST_ZOOM = 8, CLOSEST = 240, FARTHEST = 4500, START = 15_500;

/** Downloads once and keeps it for the next videos. The final name only appears when the file is complete. */
async function fetched(url: string, name: string): Promise<string> {
  const file = path.join(dataFolder(), "maps", name);
  if (fs.existsSync(file)) return file;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (let attempt = 1; ; attempt++) try {
    const r = await fetch(url, { signal: AbortSignal.timeout(120_000) });
    if (!r.ok) throw new Error(`answered ${r.status}`);
    const part = `${file}.${process.pid}-${Math.random().toString(36).slice(2)}`;
    fs.writeFileSync(part, Buffer.from(await r.arrayBuffer())); fs.renameSync(part, file);
    return file;
  } catch (e) { if (attempt === 3) throw new Error(`Couldn't download the map from ${new URL(url).hostname}: ${(e as Error).message}`); }
}
const features = async (name: string) => readJson<{ features: Feature[] }>(await fetched(`${BORDERS}/${name}.geojson`, `${name}.geojson`)).features;
const countries = () => features("ne_50m_admin_0_countries");
const hasCode = (f: Feature, code: string) => ["ADM0_A3", "ISO_A3", "ISO_A3_EH"].some((k) => f.properties[k] === code);
/** Country codes that aren't on the map. */
export async function unknownCountries(codes: string[]) { const all = await countries(); return codes.filter((c) => !all.some((f) => hasCode(f, c))); }

/** Every country, for the drawn globe. */
export async function countryShapes() {
  return (await countries()).map((f) => ({ codes: ["ADM0_A3", "ISO_A3", "ISO_A3_EH"].map((k) => String(f.properties[k])), shape: (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates) as Point[][][] }));
}
const EW = 5400, EH = 2700;
export const earthPicture = () => fetched(`${NASA}/wms/epsg4326/best/wms.cgi?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap&LAYERS=BlueMarble_ShadedRelief_Bathymetry&STYLES=&SRS=EPSG:4326&BBOX=-180,-90,180,90&WIDTH=${EW}&HEIGHT=${EH}&FORMAT=image/jpeg`, "earth.jpg");

const lines = (f: Feature) => (f.geometry.type === "LineString" ? [f.geometry.coordinates as Point[]] : f.geometry.coordinates as Point[][]);
const distance = (a: Point, b: Point) => Math.hypot((a[0] - b[0]) * Math.cos(a[1] * RAD), a[1] - b[1]);
/** The river that passes by a point. Where one line ends and exactly one other begins, it is the same river under another name. */
export function riverAt(all: Feature[], at: Point): { lines: Point[][]; label: Point } | null {
  let best: { f: Feature; point: Point; d: number } | null = null;
  for (const f of all) for (const l of lines(f)) for (const p of l) { const d = distance(p, at); if (!best || d < best.d) best = { f, point: p, d }; }
  if (!best || best.d > 0.6) return null;
  const same = best.f.properties.rivernum, pool = all.flatMap((f) => lines(f).map((l) => ({ l, own: Boolean(same) && f.properties.rivernum === same || f === best.f }))), chosen = new Set(pool.filter((x) => x.own));
  const near = (a: Point, b: Point) => distance(a, b) < 0.02;
  for (let grew = true; grew;) {
    grew = false;
    for (const x of [...chosen]) for (const end of [x.l[0], x.l.at(-1)!]) {
      const touching = pool.filter((y) => y !== x && (near(y.l[0], end) || near(y.l.at(-1)!, end)));
      if (touching.length === 1 && !chosen.has(touching[0])) { chosen.add(touching[0]); grew = true; }
    }
  }
  return { lines: [...chosen].map((x) => x.l), label: best.point };
}

export interface MapData {
  W: number; H: number; cw: number; ch: number; meters8: number; globe: number; start: number; fade: number;
  /** Where the camera stops: meters per pixel and how far the center moves. */
  country: { s: number; x: number; y: number; cx: number; cy: number }; region: { s: number; x: number; y: number };
  layers: { z: number; m: number }[]; onGlobe: string[]; borders: string[]; area: string;
  rivers: { key: string; x: number; y: number; d: string[] }[]; cities: { key: string; x: number; y: number }[];
}
export const mapPicture = (file: string, name: string) => file.replace(/\.json$/, `-${name}`);

/** Prepares everything the scene needs and writes it next to `output`, a .json file. */
export async function buildMap(place: Place, format: Format, output: string) {
  const [W, H] = format === "9:16" ? [1080, 1920] : [1920, 1080], box = format === "9:16" ? { x: 90, y: 440, w: 780, h: 560 } : { x: 760, y: 130, w: 1000, h: 680 };
  const span = (v: number[]) => [Math.min(...v), Math.max(...v)], turn = (d: number) => ((d + 540) % 360) - 180;
  // The region's own middle is the middle of every map.
  const first = place.region[0][0], [w0, w1] = span(place.region.map((p) => turn(p[0] - first))), [s0, s1] = span(place.region.map((p) => p[1])), lon = turn(first + (w0 + w1) / 2), lat = (s0 + s1) / 2;
  const world = TILE * 2 ** LAST_ZOOM, up = (b: number) => (1 - Math.asinh(Math.tan(Math.max(-85, Math.min(85, b)) * RAD)) / Math.PI) / 2 * world;
  const flat = ([a, b]: Point): Point => [turn(a - lon) / 360 * world, up(b) - up(lat)];
  const round = ([a, b]: Point): Point | null => { const d = (a - lon) * RAD, p = b * RAD, q = lat * RAD; return Math.sin(q) * Math.sin(p) + Math.cos(q) * Math.cos(p) * Math.cos(d) < 0.05 ? null : [RADIUS * Math.cos(p) * Math.sin(d), -RADIUS * (Math.cos(q) * Math.sin(p) - Math.sin(q) * Math.cos(p) * Math.cos(d))]; };
  const draw = (l: Point[], to: (p: Point) => Point | null, close = "") => { const p = l.map(to).filter((x) => x !== null); return p.length > 1 ? `M${p.map((x) => x.map((v) => v.toFixed(1)).join(" ")).join("L")}${close}` : ""; };
  const meters = (z: number) => 156_543.034 * Math.cos(lat * RAD) / 2 ** z, meters8 = meters(LAST_ZOOM);
  const fit = (points: Point[]) => {
    const p = points.map(flat), [x0, x1] = span(p.map((v) => v[0])), [y0, y1] = span(p.map((v) => v[1])), s = Math.max(CLOSEST, Math.min(FARTHEST, meters8 * Math.max((x1 - x0) / box.w, (y1 - y0) / box.h))), k = meters8 / s, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    return { s, x: box.x + box.w / 2 - W / 2 - cx * k, y: box.y + box.h / 2 - H / 2 - cy * k, cx, cy };
  };

  const all = await countries(), shapes = place.countries.map((c) => all.find((f) => hasCode(f, c))).filter((f) => f !== undefined).map((f) => (f.geometry.type === "Polygon" ? [f.geometry.coordinates as Point[][]] : f.geometry.coordinates as Point[][][]).map((p) => p[0]));
  if (shapes.length !== place.countries.length) throw new Error(`Some countries aren't on the map: ${place.countries.join(", ")}`);
  // Far islands would push the camera away, so it follows the mainland and the part closest to the region.
  const size = (r: Point[]) => { const p = r.map(flat), [x0, x1] = span(p.map((v) => v[0])), [y0, y1] = span(p.map((v) => v[1])); return (x1 - x0) * (y1 - y0); }, far = (r: Point[]) => Math.min(...r.map((p) => Math.hypot(...flat(p))));
  const main = shapes.flatMap((s) => [s.reduce((a, b) => (size(b) > size(a) ? b : a)), s.reduce((a, b) => (far(b) < far(a) ? b : a))]);
  const country = fit(main.flat()), region = fit(place.region);

  // The flat maps replace the globe before the first stop, however big the country is.
  const fade = Math.max(2600, Math.max(country.s, region.s) * 1.15), cw = Math.round(W * 1.4), ch = Math.round(H * 1.25);
  const cover = (c: { x: number; y: number }) => 1.2 * Math.max((W / 2 + Math.abs(c.x)) / (cw / 2), (H / 2 + Math.abs(c.y)) / (ch / 2));
  const zoom = (s: number, c: { x: number; y: number }) => Math.max(1, Math.min(LAST_ZOOM, Math.floor(Math.log2(meters(0) / (s * cover(c))))));
  const from = zoom(fade * 1.46, country), to = Math.max(from, zoom(region.s, region), zoom(country.s, country)), layers = Array.from({ length: to - from + 1 }, (_, i) => ({ z: from + i, m: meters(from + i) }));
  fs.mkdirSync(path.dirname(output), { recursive: true });
  await inBatches(layers, 2, async ({ z }) => {
    const n = 2 ** z, x0 = (lon + 180) / 360 * n * TILE - cw / 2, y0 = up(lat) / 2 ** (LAST_ZOOM - z) - ch / 2, tiles: [number, number][] = [];
    for (let y = Math.max(0, Math.floor(y0 / TILE)); y <= Math.min(n - 1, Math.floor((y0 + ch - 1) / TILE)); y++) for (let x = Math.floor(x0 / TILE); x <= Math.floor((x0 + cw - 1) / TILE); x++) tiles.push([x, y]);
    const names: string[] = [];
    await inBatches(tiles, 8, async ([x, y], i) => { const c = ((x % n) + n) % n; names[i] = path.basename(await fetched(`${NASA}/wmts/epsg3857/best/BlueMarble_ShadedRelief_Bathymetry/default/GoogleMapsCompatible_Level8/${z}/${y}/${c}.jpeg`, `tiles/${z}-${y}-${c}.jpg`)); });
    const graph = tiles.map(([x, y], i) => `[${i ? `o${i - 1}` : "0"}][${i + 1}]overlay=${Math.round(x * TILE - x0)}:${Math.round(y * TILE - y0)}[o${i}]`).join(";");
    await execute(ffmpeg("ffmpeg"), ["-v", "error", "-y", "-f", "lavfi", "-i", `color=c=0x050b1c:s=${cw}x${ch}`, ...names.flatMap((x) => ["-i", x]), "-filter_complex", graph, "-map", `[o${tiles.length - 1}]`, "-frames:v", "1", "-q:v", "2", mapPicture(output, `${z}.jpg`)], { folder: path.join(dataFolder(), "maps", "tiles") });
  });
  await buildGlobe(lat, lon, mapPicture(output, "globe.png"));

  const water = place.rivers.length ? await features("ne_10m_rivers_lake_centerlines") : [];
  // A smooth, dashed outline: nobody knows the exact border of a people this old.
  const p = place.region.map(flat), mid = (a: Point, b: Point) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], say = (a: number[]) => a.map((v) => v.toFixed(1)).join(" ");
  const map: MapData = {
    W, H, cw, ch, meters8, globe: EARTH / RADIUS, start: START, fade, country, region, layers,
    onGlobe: shapes.flat().map((r) => draw(r, round, "Z")).filter(Boolean), borders: shapes.flat().map((r) => draw(r, flat, "Z")),
    area: `M${say(mid(p.at(-1)!, p[0]))}${p.map((a, i) => `Q${say(a)} ${say(mid(a, p[(i + 1) % p.length]))}`).join("")}Z`,
    rivers: place.rivers.flatMap((r) => { const found = riverAt(water, [r.lon, r.lat]); if (!found) return []; const [x, y] = flat(found.label); return [{ key: r.key, x, y, d: found.lines.map((l) => draw(l, flat)) }]; }),
    cities: place.cities.map((c) => { const [x, y] = flat([c.lon, c.lat]); return { key: c.key, x, y }; }),
  };
  save(output, map);
}

/** Looks at the Earth from right above the place, with a soft blue edge. */
async function buildGlobe(lat: number, lon: number, output: string) {
  const earth = await earthPicture(), raw = `${output}.raw`;
  try {
    await execute(ffmpeg("ffmpeg"), ["-v", "error", "-y", "-i", earth, "-f", "rawvideo", "-pix_fmt", "rgb24", raw]);
    const e = fs.readFileSync(raw), o = Buffer.alloc(GLOBE * GLOBE * 4), sin = Math.sin(lat * RAD), cos = Math.cos(lat * RAD), edge = [120, 180, 255];
    if (e.length !== EW * EH * 3) throw new Error("The picture of the Earth came in an unexpected size.");
    for (let j = 0; j < GLOBE; j++) {
      // The panel shares this process: it gets a turn now and then.
      if (j % 100 === 0) await new Promise((ok) => setImmediate(ok));
      for (let i = 0; i < GLOBE; i++) {
        const x = (i - GLOBE / 2) / RADIUS, y = -(j - GLOBE / 2) / RADIUS, d = Math.hypot(x, y), at = (j * GLOBE + i) * 4;
        if (d < 1) {
          const cc = Math.sqrt(1 - d * d), v = (90 - Math.asin(cc * sin + y * cos) / RAD) / 180 * (EH - 1), u = (((lon + Math.atan2(x, cos * cc - y * sin) / RAD + 180) % 360 + 360) % 360) / 360 * (EW - 1);
          const u0 = Math.floor(u), v0 = Math.floor(v), a = u - u0, b = v - v0, u1 = (u0 + 1) % EW, v1 = Math.min(v0 + 1, EH - 1), light = 1.15 * (0.45 + 0.55 * cc ** 0.6), haze = d ** 9 * 0.55;
          for (let m = 0; m < 3; m++) { const c = (e[(v0 * EW + u0) * 3 + m] * (1 - a) + e[(v0 * EW + u1) * 3 + m] * a) * (1 - b) + (e[(v1 * EW + u0) * 3 + m] * (1 - a) + e[(v1 * EW + u1) * 3 + m] * a) * b; o[at + m] = Math.min(255, c * light * (1 - haze) + edge[m] * haze); }
          o[at + 3] = 255 * Math.min(1, (1 - d) * RADIUS / 2);
        } else if (d < 1.033) { o[at] = 110; o[at + 1] = 170; o[at + 2] = 255; o[at + 3] = 150 * (1 - (d - 1) / 0.033) ** 2; }
      }
    }
    fs.writeFileSync(raw, o);
    await execute(ffmpeg("ffmpeg"), ["-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${GLOBE}x${GLOBE}`, "-i", raw, output]);
  } finally { fs.rmSync(raw, { force: true }); }
}

/** How long the object of the opening stays, before the satellite: until the sentence that starts talking about the place. */
export function objectTime(lines: { start: number; text: string }[], seconds: number) {
  const sentences = lines.filter((l, i) => i && /[.!?。！？…]["”»’)]*$/.test(lines[i - 1].text) && l.start >= 2.5 && l.start <= seconds * 0.45);
  return Number((sentences.at(-1)?.start ?? Math.min(4, seconds * 0.35)).toFixed(3));
}
/** Where the first city of the place is on the screen when the scene ends, or the middle of the region. */
export function placeOnScreen(file: string): Point {
  const m = readJson<MapData>(file), k = m.meters8 / m.region.s, c = m.cities[0], p: Point = c ? [m.W / 2 + m.region.x + c.x * k, m.H / 2 + m.region.y + c.y * k] : [-1, -1];
  return p[0] > 0 && p[0] < m.W && p[1] > 0 && p[1] < m.H ? p : m.H > m.W ? [480, 720] : [1260, 470];
}
/** The scene itself. The texts come from the script, so each language shows its own names. */
export function satelliteScene(file: string, scene: string, screen: Record<string, string>, assets: string) {
  const m = readJson<MapData>(file), tall = m.H > m.W, picture = (n: string) => { fs.copyFileSync(mapPicture(file, n), path.join(assets, `${scene}-${n}`)); return `<img class="${n === "globe.png" ? "globe" : "map"}" src="assets/${scene}-${n}" alt="">`; };
  const size = (key: string, max: number, room: number) => Math.round(Math.min(max, room / (0.72 * Math.max(1, (screen[key] ?? "").length)))), svg = (name: string, inner: string) => `<svg class="${name}" viewBox="0 0 ${m.W} ${m.H}"><g>${inner}</g></svg>`, paths = (list: string[], c: string) => list.map((d) => `<path class="${c}" d="${d}"/>`).join("");
  const stars = Array.from({ length: 110 }, (_, i) => `<i style="left:${(i * 7919) % m.W}px;top:${(i * 104_729) % m.H}px;width:${1 + (i * 31) % 4}px;height:${1 + (i * 31) % 4}px;opacity:${(0.3 + (i % 6) / 10).toFixed(1)}"></i>`).join("");
  const text = (key: string, c: string) => (screen[key] ? `<span class="${c}" data-text="${key}"></span>` : "");
  // Two cities close to each other would cover one another's name.
  const cities = m.cities.map((c, i) => { const k = m.meters8 / m.region.s, left = c.x * k + m.region.x + m.W / 2 > m.W * (tall ? 0.6 : 0.76) || m.cities.slice(0, i).some((o) => Math.abs(o.y - c.y) * k < 80 && Math.abs(o.x - c.x) * k < 330 && o.x > c.x); return `<div class="city${left ? " left" : ""}"><b data-text="${c.key}"></b></div>`; }).join("");
  const { onGlobe, borders, area, rivers, ...rest } = m;
  return {
    style: `background:#04060d;.sky,.sky i,.map,.globe,svg,.river-name,.city,.names,.title{position:absolute}.sky{inset:0}.sky i{border-radius:50%;background:#fff}
.map{left:${(m.W - m.cw) / 2}px;top:${(m.H - m.ch) / 2}px;width:${m.cw}px;height:${m.ch}px;opacity:0}.globe{left:${(m.W - GLOBE) / 2}px;top:${(m.H - GLOBE) / 2}px;width:${GLOBE}px;height:${GLOBE}px}
svg{inset:0;width:${m.W}px;height:${m.H}px;overflow:visible}path{vector-effect:non-scaling-stroke;stroke-linejoin:round;stroke-linecap:round}.border{fill:#FFC93C;fill-opacity:.3;stroke:#FFC93C;stroke-width:7}.water{fill:none;stroke:#4CC9F0;stroke-width:7}.area{fill:#FF6B57;fill-opacity:.36;stroke:#FF6B57;stroke-width:8;stroke-dasharray:22 14}
.river-name{left:0;top:0;opacity:0;font:900 46px/1 "Inter";color:#BFEFFF;text-shadow:0 0 10px #000,0 0 18px #000;white-space:nowrap}
.city{left:${m.W / 2}px;top:${m.H / 2}px;opacity:0}.city::before{content:"";position:absolute;left:-15px;top:-15px;width:18px;height:18px;border-radius:50%;background:#FFC93C;border:6px solid #1B1B3A}.city b{position:absolute;left:30px;top:-34px;padding:12px 20px;border-radius:14px;background:#10131CE6;color:#fff;font:900 48px/1 "Inter";white-space:nowrap}.city.left b{left:auto;right:30px}
.names{left:0;top:0;display:grid;justify-items:center;gap:14px;opacity:0}.title{left:${tall ? 120 : 200}px;top:${tall ? 310 : 130}px;display:grid;justify-items:start;gap:18px;opacity:0}.big{font-family:"Archivo Black";line-height:1;color:#fff;text-shadow:0 0 14px #000c,0 6px 30px #000c;white-space:nowrap}.names .big{font-size:${size("country", 92, 660)}px}.title .big{font-size:${size("place", 104, tall ? 700 : 560)}px}.note{padding:13px 20px;border-radius:12px;background:#FFC93C;color:#1B1B3A;font:700 44px/1 "Inter";white-space:nowrap}`,
    body: `<div class="sky">${stars}</div>${picture("globe.png")}${m.layers.map((l) => picture(`${l.z}.jpg`)).join("")}${svg("over-globe", paths(onGlobe, "border"))}${svg("over-map", `<g class="country">${paths(borders, "border")}</g><g class="rivers">${paths(rivers.flatMap((r) => r.d), "water")}</g>${paths([area], "area")}`)}${rivers.map((r) => `<div class="river-name" data-text="${r.key}"></div>`).join("")}<div class="names">${text("country", "big")}${text("countryNote", "note")}</div>${cities}<div class="title">${text("place", "big")}${text("note", "note")}</div>`,
    script: `Factory.scene((tl, api) => {
const M = ${JSON.stringify({ ...rest, rivers: rivers.map(({ x, y }) => ({ x, y, left: x * m.meters8 / m.country.s + m.country.x > m.W * (tall ? 0.02 : 0.28) })) })}, one = (s) => api.q(s)[0], T = api.duration, C = M.country, R = M.region, part = (v) => Math.max(0, Math.min(1, v));
const st = { l: Math.log(M.start), x: 0, y: ${tall ? -55 : 0}, country: 0, rivers: 0, names: 0, area: 0 };
const globe = one(".globe"), sky = one(".sky"), maps = api.q(".map"), over = one(".over-globe"), on = one(".over-map"), land = one(".country"), water = one(".rivers"), area = one(".area"), names = api.q(".river-name"), cities = api.q(".city"), name = one(".names");
// Over the region, a river only keeps its name where it covers neither a city, the title, the caption nor the edge.
const free = M.rivers.map((r) => { const k = M.meters8 / R.s, x = M.W / 2 + R.x + r.x * k + (r.left ? -140 : 140), y = M.H / 2 + R.y + r.y * k - 40; return x > 170 && x < M.W - 170 && y > ${tall ? 560 : 330} && y < M.H * ${tall ? ".52" : ".94"} && M.cities.every((c) => Math.abs(M.W / 2 + R.x + c.x * k - x) > 380 || Math.abs(M.H / 2 + R.y + c.y * k - y) > 90); });
const draw = () => {
  const s = Math.exp(st.l), k = M.meters8 / s, g = M.globe / s, high = part((s - M.fade) / (M.fade * .46)), move = (z) => "translate(" + (M.W / 2 + st.x) + " " + (M.H / 2 + st.y) + ") scale(" + z + ")";
  gsap.set(globe, { x: st.x, y: st.y, scale: g, opacity: high > 0 || s > M.fade * .6 ? 1 : 0 }); gsap.set(sky, { scale: 1 + (Math.log(M.start) - st.l) * .12 });
  M.layers.forEach((l, i) => { const z = l.m / s, c = Math.min((z * M.cw / 2 - Math.abs(st.x)) / (M.W / 2), (z * M.ch / 2 - Math.abs(st.y)) / (M.H / 2)); gsap.set(maps[i], { x: st.x, y: st.y, scale: z, opacity: part((c - 1) / .15) * (1 - high) }); });
  over.firstElementChild.setAttribute("transform", move(g)); on.firstElementChild.setAttribute("transform", move(k));
  over.style.opacity = st.country * high; on.style.opacity = 1 - high; land.style.opacity = st.country * (1 - st.area * .75); water.style.opacity = st.rivers; area.style.opacity = st.area;
  M.rivers.forEach((r, i) => gsap.set(names[i], { x: M.W / 2 + st.x + r.x * k + (r.left ? -18 : 18), xPercent: r.left ? -100 : 0, y: M.H / 2 + st.y + r.y * k - 60, opacity: st.names * (1 - high) * (st.area > .5 && !free[i] ? 0 : 1) }));
  M.cities.forEach((c, i) => gsap.set(cities[i], { x: st.x + c.x * k, y: st.y + c.y * k }));
  gsap.set(name, { x: M.W / 2 + st.x + C.cx * k, y: M.H / 2 + st.y + C.cy * k, xPercent: -50, yPercent: -50 });
};
draw();
// The camera leaves the country when a sentence starts, near the middle of the scene.
const near = api.lines.map((l) => l.start).filter((v) => v > T * .42 && v < T * .68), leave = near.length ? near[0] : T * .58, arrive = Math.min(3.4, T * .24), go = (o, d, at, ease = "power2.inOut") => tl.to(st, { ...o, duration: d, ease, onUpdate: draw }, at), drift = 1.07;
const fall = Math.min(2, T * .2), landed = leave + fall, switchAt = arrive + (leave - arrive) * .3;
go({ l: Math.log(C.s * drift), x: C.x, y: C.y }, arrive - .3, .3); go({ country: 1 }, .6, arrive * .35, "none"); go({ l: Math.log(C.s) }, leave - arrive, arrive, "none");
// The country first, while the camera comes down. Then its rivers, which take the place of its name.
tl.fromTo(name, { opacity: 0 }, { opacity: 1, duration: .3 }, arrive * .55); tl.to(name, { opacity: 0, duration: .25 }, ${rivers.length ? "switchAt" : "leave"});
${rivers.length ? 'go({ rivers: 1 }, .4, arrive - .2, "none"); go({ names: 1 }, .3, switchAt + .15, "none"); go({ names: 0 }, .25, leave + .15, "none");' : ""}
go({ l: Math.log(R.s * drift), x: R.x, y: R.y }, fall, leave); go({ area: 1 }, .7, leave + fall * .3, "none"); go({ l: Math.log(R.s) }, Math.max(.1, T - landed), landed, "none");
tl.fromTo(api.q(".title"), { opacity: 0 }, { opacity: 1, duration: .35 }, leave + fall * .3); go({ names: 1 }, .35, landed, "none");
cities.forEach((c, i) => tl.fromTo(c, { opacity: 0 }, { opacity: 1, duration: .3 }, leave + fall * .35 + i * .3));
});`,
  };
}
