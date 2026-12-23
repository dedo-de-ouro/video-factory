import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import type { Origin } from "../../core/types.ts";
const data = fs.mkdtempSync(path.join(os.tmpdir(), "factory-satellite-"));
process.env.FACTORY_DATA = data;
const { riverAt } = await import("../../composition/satellite.ts"), { prepareRequest } = await import("../../core/request.ts"), { checkScript } = await import("../../core/script.ts"), { closeDatabase } = await import("../../core/database.ts");
after(() => { closeDatabase(); fs.rmSync(data, { recursive: true, force: true }); });

const ORIGINS: Origin[] = ["satellite", "code", "museum"];
const example = () => ({
  title: "Sumer", description: "Who they were", tags: ["history"], sources: [],
  scenes: [
    { id: "place", line: "From up here you can see where it began.", visual: "The descent", origin: "satellite", screen: { country: "Iraq", place: "Sumer", river1: "Euphrates", city1: "Ur" }, place: { countries: ["IRQ"], region: [[44.6, 32.2], [47.3, 31.4], [45.7, 30.6]], rivers: [{ key: "river1", lat: 31.5, lon: 45.4 }], cities: [{ key: "city1", lat: 30.96, lon: 46.1 }], extra: "dropped" } },
    { id: "cup", line: "This cup is five thousand years old.", visual: "The cup", origin: "museum", screen: { name: "Stone cup" }, piece: "1982.1" },
  ] as Record<string, any>[],
});

test("satellite: keeps the place and the object, and a translation can't change them", () => {
  const base = checkScript(example(), ORIGINS), other = example();
  assert.deepEqual(Object.keys(base.scenes[0].place!), ["countries", "region", "rivers", "cities"]);
  assert.equal(base.scenes[1].piece, "1982.1");
  delete other.scenes[0].place; other.scenes[1].piece = "1.1"; other.scenes[0].screen.country = "Iraque";
  const translated = checkScript(other, ORIGINS, base);
  assert.deepEqual(translated.scenes[0].place, base.scenes[0].place);
  assert.equal(translated.scenes[1].piece, "1982.1");
  assert.equal(translated.scenes[0].screen.country, "Iraque");
});

test("satellite: says what is wrong with a place or an object", () => {
  const wrong = (change: (s: Record<string, any>[]) => void, message: RegExp) => { const e = example(); change(e.scenes); assert.throws(() => checkScript(e, ORIGINS), message); };
  wrong((s) => delete s[0].place, /place\.countries.*place\.region/);
  wrong((s) => (s[0].place.countries = ["Iraq"]), /three letters/);
  wrong((s) => (s[0].place.region = [[200, 10], [0, 0], [1, 1]]), /longitude, latitude/);
  wrong((s) => (s[0].place.cities = [{ key: "city9", lat: 1, lon: 1 }]), /each key must be a text/);
  wrong((s) => delete s[0].screen.place, /needs the text "place"/);
  wrong((s) => (s[1].piece = "../../etc"), /accession number/);
  assert.equal(prepareRequest({ channel: "curiosities", topic: "The people of Sumer", scenes: "satellite" }).scenes, "satellite");
});

test("satellite: a river goes on under another name, but stops where others join", () => {
  const line = (rivernum: number, coordinates: [number, number][]) => ({ properties: { rivernum }, geometry: { type: "LineString", coordinates } });
  const all = [line(1, [[0, 0], [1, 0]]), line(2, [[1, 0], [2, 0]]), line(3, [[2, 0], [3, 0]]), line(4, [[2, 1], [2, 0]]), line(5, [[9, 9], [9, 8]])];
  assert.equal(riverAt(all, [0.1, 0.1])!.lines.length, 2);
  assert.equal(riverAt(all, [5, 5]), null);
});
