import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const data = fs.mkdtempSync(path.join(os.tmpdir(), "globe-")); process.env.FACTORY_DATA = data;
const { frameOf, momentsOf, placeBefore } = await import("../../composition/globe.ts"), { compose } = await import("../../composition/compose.ts"), { checkGlobe, checkScript } = await import("../../core/script.ts"), { readStyle } = await import("../../core/styles.ts"), { prepareRequest } = await import("../../core/request.ts"), { save, videoFolder } = await import("../../core/config.ts"), { closeDatabase } = await import("../../core/database.ts");
after(() => { closeDatabase(); fs.rmSync(data, { recursive: true, force: true }); });

const stop = (x = {}) => ({ countries: ["AAA"], lon: 10, lat: 10, pin: true, panel: "none" as const, ...x }), box = { w: 640, h: 640 };
const square = (lon: number, lat: number, half: number): [number, number][][] => [[[lon - half, lat - half], [lon + half, lat - half], [lon + half, lat + half], [lon - half, lat + half], [lon - half, lat - half]]];
const scene = (id: string, x = {}, screen = {}) => ({ id, line: `Here is ${id}, a town.`, visual: "v", origin: "code" as const, screen: { tag: "A place", keys: id, ...screen }, globe: stop(x) });
const script = (...scenes: unknown[]) => ({ title: "T", description: "D", tags: [], sources: [], scenes }) as never;

test("globe: the camera looks at the mainland and stays within its limits", () => {
  const f = frameOf(stop(), [[square(20, 10, 5), square(60, 10, 0.5)]], box); assert.ok(Math.abs(f.lon - 20) < 0.5 && Math.abs(f.lat - 10) < 0.7, JSON.stringify(f)); assert.ok(f.r > 3000 || f.r === 3000);
  assert.ok(frameOf(stop({ lon: 0, lat: 0 }), [[square(0, 0, 30)]], box).r < 700); assert.equal(frameOf(stop({ pin: false }), [], box).r, 500);
  assert.equal(frameOf(stop({ lon: 0, lat: 0 }), [[square(170, 0, 5)]], box).r, 500);
});
test("globe: the panel waits for the trip and for the next sentence", () => {
  const drawing = stop({ panel: "drawing" });
  assert.deepEqual(momentsOf(stop(), undefined, 5, [{ start: 0 }]), { travel: 2, opens: null });
  assert.equal(momentsOf(drawing, stop({ lon: 90 }), 10, [{ start: 0 }, { start: 3 }, { start: 5 }]).opens, 3);
  assert.deepEqual(momentsOf(drawing, stop(), 10, [{ start: 0 }]), { travel: 0, opens: 0.15 });
});
test("globe: the script needs a place in every scene and keeps only known fields", () => {
  const good = script(scene("one"), scene("two", { panel: "number", other: 1 }, { number: "5,000", unit: "years" })), r = checkGlobe(checkScript(good, ["code"]));
  assert.deepEqual(r.scenes[1].globe, stop({ panel: "number" })); assert.deepEqual(placeBefore(r, 1), stop()); assert.equal(placeBefore(r, 0), undefined);
  const no = (s: unknown, why: RegExp) => assert.throws(() => checkGlobe(checkScript(s, ["code"])), why);
  no(script({ ...scene("one"), globe: undefined }), /needs globe/); no(script(scene("one", { countries: ["Peru"] })), /three letters/); no(script(scene("one", { panel: "number" })), /and number/);
  no(script(scene("one", {}, { title: "x" })), /accepts only/); no(script(scene("one", {}, { keys: "absent" })), /copied from the line/); no(script(scene("a"), scene("b"), scene("c"), scene("d")), /one third/);
  assert.throws(() => readStyle({ name: "A", visual: "b", globe: true, handwritten: true }), /either/); assert.equal(readStyle({ name: "A", visual: "b", globe: true }).globe, true);
});
test("globe: one layer runs under the video, and only drawings have a scene of their own", async () => {
  const at = (...x: string[]) => path.join(videoFolder("globe"), ...x);
  save(path.join(data, "maps/ne_50m_admin_0_countries.geojson"), { features: [{ properties: { ADM0_A3: "AAA" }, geometry: { type: "Polygon", coordinates: square(10, 10, 5) } }] }); save(path.join(data, "maps/earth.jpg"), "x");
  save(at("script.en-US.json"), script(scene("map"), scene("draw", { panel: "drawing" }), { id: "photo", line: "x", visual: "", origin: "museum", screen: { name: "</script>" }, piece: "1.1" }));
  save(at("voice/en-US/timings.json"), { language: "en-US", duration: 9, scenes: [{ id: "map", start: 0, end: 3 }, { id: "draw", start: 3, end: 6 }, { id: "photo", start: 6, end: 9 }], captions: [{ start: 0, end: 3, text: "Here is map" }, { start: 3, end: 6, text: "Here is draw" }, { start: 6, end: 9, text: "A photo" }] });
  for (const f of ["voice/en-US/full.wav", "scenes/photo-9x16.jpg"]) save(at(f), "x");
  save(at("scenes/draw.html"), "<div class=\"a\"></div><script>Factory.scene(() => {});</script>");
  const folder = await compose("globe", prepareRequest({ channel: "curiosities", topic: "Globes", languages: ["en-US"], platforms: ["shorts"], style: "animated-globe" }), "en-US", "9:16"), html = fs.readFileSync(path.join(folder, "index.html"), "utf8"), layer = fs.readFileSync(path.join(folder, "assets/globe-data.js"), "utf8");
  assert.deepEqual(fs.readdirSync(path.join(folder, "compositions")).sort(), ["draw.html", "factory-globe.html", "photo.html"]);
  // The globe shows the words of its own scenes; the photo keeps its caption.
  assert.deepEqual([...html.matchAll(/id="caption-(\d+)"/g)].map((m) => m[1]), ["2"]); assert.match(html, /globe\.js/);
  const g = JSON.parse(layer.slice("window.GLOBE=".length, -1)); assert.equal(g.stops.length, 2); assert.equal(g.stops[0].panel, null); assert.equal(g.stops[1].lines[0].text, "Here is draw"); assert.match(fs.readFileSync(path.join(folder, "compositions/draw.html"), "utf8"), /Factory\.panel\(0\.15\)/);
});
