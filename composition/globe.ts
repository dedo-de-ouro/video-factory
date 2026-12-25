// One drawn globe that runs under the whole video and travels from place to place. The factory also sets the words and the numbers over it.
import fs from "node:fs";
import path from "node:path";
import type { Format, GlobeStop, Script, Timings } from "../core/types.ts";
import { countryShapes, earthPicture } from "./satellite.ts";

type Point = [number, number];
type Shape = Point[][];
interface Pose { lon: number; lat: number; r: number; x: number; y: number }
/** The size of the drawings, the same in every format. */
export const PANEL = { w: 920, h: 780 };
const RAD = Math.PI / 180, WIDE = 500, CLOSEST = 3000;

const orthographic = ([lon, lat]: Point, at: Point): [number, number, number] => {
  const l = (lon - at[0]) * RAD, p = lat * RAD, q = at[1] * RAD;
  return [Math.cos(p) * Math.sin(l), Math.cos(q) * Math.sin(p) - Math.sin(q) * Math.cos(p) * Math.cos(l), Math.sin(q) * Math.sin(p) + Math.cos(q) * Math.cos(p) * Math.cos(l)];
};
const back = (x: number, y: number, at: Point): Point => { const z = Math.sqrt(Math.max(0, 1 - x * x - y * y)), q = at[1] * RAD; return [at[0] + Math.atan2(x, z * Math.cos(q) - y * Math.sin(q)) / RAD, Math.asin(Math.max(-1, Math.min(1, y * Math.cos(q) + z * Math.sin(q)))) / RAD]; };

/** Where the camera stops so that the countries fill the free area. Far islands would push it away, so it looks at the mainland. */
export function frameOf(stop: GlobeStop, shapes: Shape[][], box: { w: number; h: number }) {
  const at: Point = [stop.lon, stop.lat];
  if (!shapes.length) return { lon: stop.lon, lat: stop.lat, r: stop.pin ? 1500 : WIDE };
  const span = (r: Point[]) => { const p = r.map((x) => orthographic(x, at)); return p.some((x) => x[2] < 0.05) ? null : { x0: Math.min(...p.map((v) => v[0])), x1: Math.max(...p.map((v) => v[0])), y0: Math.min(...p.map((v) => v[1])), y1: Math.max(...p.map((v) => v[1])) }; };
  const main = shapes.flatMap((polygons) => { const s = polygons.map((p) => span(p[0])).filter((x) => x !== null); return s.length ? [s.reduce((a, b) => ((b.x1 - b.x0) * (b.y1 - b.y0) > (a.x1 - a.x0) * (a.y1 - a.y0) ? b : a))] : []; });
  if (!main.length) return { lon: stop.lon, lat: stop.lat, r: WIDE };
  const x0 = Math.min(...main.map((m) => m.x0)), x1 = Math.max(...main.map((m) => m.x1)), y0 = Math.min(...main.map((m) => m.y0)), y1 = Math.max(...main.map((m) => m.y1));
  const [lon, lat] = back((x0 + x1) / 2, (y0 + y1) / 2, at);
  return { lon, lat, r: Math.max(WIDE, Math.min(CLOSEST, box.w / (x1 - x0), box.h / (y1 - y0))) };
}

const same = (a: GlobeStop | undefined, b: GlobeStop) => Boolean(a) && a!.countries.join() === b.countries.join() && Math.abs(a!.lon - b.lon) < 1 && Math.abs(a!.lat - b.lat) < 1;
/** When the trip ends and when the panel opens, in seconds of the scene. After a trip, the panel waits for the next sentence; without one, it opens at once. */
export function momentsOf(stop: GlobeStop, before: GlobeStop | undefined, duration: number, lines: { start: number }[]) {
  const travel = same(before, stop) ? 0 : Math.min(before ? 2 : 2.8, duration * 0.4), next = travel === 0 ? 0.15 : lines.map((l) => l.start).find((s) => s >= Math.max(0.3, travel * 0.8) && s <= duration * 0.55);
  return { travel, opens: stop.panel === "none" ? null : next ?? Math.max(0.3, travel) };
}
/** The last place shown before scene i. */
export const placeBefore = (r: Script, i: number) => r.scenes.slice(0, i).reverse().find((c) => c.globe)?.globe;

/** Writes the globe of one video into the project and returns its composition. */
export async function globeLayer(r: Script, t: Timings, format: Format, platform: string, language: string) {
  const [W, H] = format === "9:16" ? [1080, 1920] : [1920, 1080], tall = H > W, world = await countryShapes(), assets = path.join(platform, "assets");
  fs.copyFileSync(await earthPicture(), path.join(assets, "earth.jpg"));
  fs.copyFileSync(path.join(import.meta.dirname, "globe.js"), path.join(assets, "globe.js"));
  const free = tall ? { x: 540, y: 760, w: 640, h: 640 } : { x: 960, y: 470, w: 760, h: 520 };
  const stops = r.scenes.flatMap((c, i) => {
    if (!c.globe) return [];
    const { start, end } = t.scenes[i], g = c.globe, lines = t.captions.filter((l) => l.start >= start - 1e-6 && l.start < end - 1e-6), m = momentsOf(g, placeBefore(r, i), end - start, lines.map((l) => ({ start: l.start - start })));
    const f = frameOf(g, g.countries.map((x) => world.find((w) => w.codes.includes(x))?.shape ?? []), free), shift = (y: number, k: number): Pose => ({ ...f, x: tall ? 540 : 1430, y: tall ? y : 470, r: Math.max(WIDE * 0.9, f.r * k) });
    // With a panel, the place moves to what is left free.
    return [{ start, end, travel: m.travel, opens: m.opens, base: { ...f, x: free.x, y: free.y }, panel: g.panel === "none" ? null : g.panel === "number" ? shift(560, 0.74) : shift(700, 0.95), kind: g.panel, lon: g.lon, lat: g.lat, pin: g.pin, countries: g.countries, texts: c.screen, lines: lines.map((l) => ({ start: l.start, end: l.end, text: l.text })) }];
  });
  const map = world.map((w) => ({ c: w.codes, p: w.shape.map((p) => p.map((q) => q.map(([a, b]) => [Number(a.toFixed(2)), Number(b.toFixed(2))]))) }));
  fs.writeFileSync(path.join(assets, "globe-data.js"), `window.GLOBE=${JSON.stringify({ W, H, language, duration: t.duration, stops, map }).replace(/</g, "\\u003c")};`);
  return `<template><style>#stage-factory-globe img{position:absolute;left:0;top:0;width:2px;height:1px;opacity:0}#stage-factory-globe i{position:absolute;opacity:0;font:400 40px "Archivo Black"}#stage-factory-globe i+i{font:700 40px "Inter"}</style>
<div id="factory-globe-root" data-composition-id="factory-globe" data-width="${W}" data-height="${H}" data-duration="${t.duration}" style="position:absolute;inset:0"><div id="stage-factory-globe" style="position:absolute;inset:0;background:#02050f"><i aria-hidden="true">.</i><i aria-hidden="true">.</i><img src="assets/earth.jpg" alt=""><canvas width="${W}" height="${H}" style="position:absolute;inset:0"></canvas></div></div>
<script>window.FactoryGlobe();</script></template>`;
}

/** The frame of a drawing: the AI fills it and the factory opens and closes it. */
export function panelScene(inner: { style: string; body: string; script: string }, id: string, opens: number, format: Format, plain = false) {
  // A plain one leaves room for the caption and has no border: the style draws its own.
  const [left, top, k] = format === "9:16" ? (plain ? [80, 230, 0.96] : [80, 330, 1]) : plain ? [130, 130, 1.05] : [130, 130, 0.82];
  return {
    style: `.factory-place{position:absolute;left:${left}px;top:${top}px;width:${PANEL.w}px;height:${PANEL.h}px;transform:scale(${k});transform-origin:0 0}.factory-card{position:absolute;inset:0;opacity:0}.factory-edge{position:absolute;inset:-12px;border-radius:52px;background:linear-gradient(135deg,#8CBEFF,#22375f 45%,#FFC83C);box-shadow:0 26px 70px #000a}.factory-edge::after{content:"";position:absolute;inset:3px;border-radius:49px;background:#0b1833}.factory-picture{position:absolute;inset:0;border-radius:40px;overflow:hidden;background:#0b1833${plain ? ";box-shadow:0 26px 90px #000" : ""}}.factory-picture{${inner.style}}`,
    body: `<div class="factory-place"><div class="factory-card">${plain ? "" : '<div class="factory-edge"></div>'}<div class="factory-picture">${inner.body}</div></div></div>`,
    script: `${inner.script}\nFactory.panel(${opens});`,
  };
}
