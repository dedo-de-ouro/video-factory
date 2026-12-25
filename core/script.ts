import type { GlobeStop, Origin, Place, Scene, Script, Spot } from "./types.ts";

export const SCRIPT_FORMAT = `{"title": "up to 90 characters", "description": "...", "tags": ["..."], "scenes": [{"id": "hook", "line": "...", "visual": "...", "origin": "code", "screen": {"key": "text"}}], "sources": [{"claim": "...", "url": "an address you opened or the calculation"}]}`;

/** Extra fields of the scenes made with real images. */
export const REAL_FORMAT = `A "satellite" scene also has "place", and a "museum" scene also has "piece":
{"id": "place", "origin": "satellite", "screen": {"country": "Iraq", "countryNote": "as it is today", "place": "Sumer", "note": "south of today's Iraq", "river1": "Euphrates", "city1": "Ur", "hook": "Born to *count barley*"}, "place": {"countries": ["IRQ"], "region": [[44.6, 32.2], [47.3, 31.4], [45.7, 30.6]], "rivers": [{"key": "river1", "lat": 31.5, "lon": 45.4}], "cities": [{"key": "city1", "lat": 30.96, "lon": 46.1}]}, "object": "a huge ear of barley beside a clay tablet with ten marks, among full sacks", ...}
{"id": "cup", "origin": "museum", "screen": {"name": "Stone cup", "date": "3100 to 2900 BC"}, "piece": "1982.1", ...}`;

/** Extra field of the scenes of a style with the globe. */
export const GLOBE_FORMAT = `In this style, every scene with origin "code" also has "globe", and its screen has only the texts below:
{"id": "age", "origin": "code", "screen": {"tag": "Peru · South America", "keys": "five thousand years", "number": "5,000", "unit": "years", "from": "Caral", "to": "today"}, "globe": {"countries": ["PER"], "lon": -77.52, "lat": -10.89, "pin": true, "panel": "number"}, ...}`;

/** The globe shows the place of each scene, with at most one panel over it. */
export function checkGlobe(r: Script) {
  const e: string[] = [];
  for (const c of r.scenes) {
    const g = c.globe, n = `scene ${c.id}`, keys = Object.keys(c.screen);
    if (c.origin !== "code") continue;
    if (!g) { e.push(`${n}: needs globe`); continue; }
    const allowed = g.panel === "number" ? ["tag", "keys", "number", "unit", "from", "to"] : ["tag", "keys"], long = Object.entries({ tag: 34, keys: 90, number: 12, unit: 14, from: 18, to: 18 }).filter(([k, max]) => (c.screen[k] ?? "").length > max).map(([k, max]) => `${k} up to ${max}`);
    if (!c.screen.tag || !c.screen.keys || (g.panel === "number" && !c.screen.number)) e.push(`${n}: screen needs tag, keys${g.panel === "number" ? " and number" : ""}`);
    if (keys.some((k) => !allowed.includes(k))) e.push(`${n}: with the panel "${g.panel}", screen accepts only ${allowed.join(", ")}`);
    if (long.length) e.push(`${n}: too many characters, use ${long.join(", ")}`);
    if (Boolean(c.screen.from) !== Boolean(c.screen.to)) e.push(`${n}: from and to go together`);
    const line = ` ${c.line.toLowerCase()} `; if (c.screen.keys && !c.screen.keys.split(/[,、，]/).every((k) => line.includes(k.trim().toLowerCase()))) e.push(`${n}: keys must be words copied from the line, separated by commas`);
  }
  const code = r.scenes.filter((c) => c.origin === "code"), drawings = code.filter((c) => c.globe?.panel === "drawing").length;
  if (code.length > 3 && drawings < code.length / 3) e.push("at least one third of the scenes need the panel drawing, or the video shows only maps");
  if (e.length) throw new Error(e.join("; "));
  return r;
}

const point = (lon: unknown, lat: unknown) => typeof lon === "number" && typeof lat === "number" && Math.abs(lon) <= 180 && Math.abs(lat) <= 75;
function checkReal(c: Scene, i: number): string[] {
  const e: string[] = [], n = `scene ${i + 1}`, screen = c.screen ?? {}, g = c.globe as GlobeStop | undefined, need = (keys: string[]) => { for (const k of keys) if (!screen[k]) e.push(`${n}: screen needs the text "${k}"`); };
  if (g !== undefined && (typeof g !== "object" || !g || !Array.isArray(g.countries) || g.countries.length > 12 || g.countries.some((x) => typeof x !== "string" || !/^[A-Z]{3}$/.test(x)) || !point(g.lon, g.lat) || typeof g.pin !== "boolean" || !["none", "number", "drawing"].includes(g.panel))) e.push(`${n}: globe needs countries (a list of up to 12 codes of three letters, or empty), lon, lat, pin (true or false) and panel (none, number or drawing)`);
  if (c.origin === "museum") { need(["name"]); if (typeof c.piece !== "string" || !/^\d{1,4}\.[\w.]{1,20}$/.test(c.piece)) e.push(`${n}: piece must be the accession number of the object, such as 1982.1`); }
  if (c.origin !== "satellite") return e;
  const p = c.place as Place | undefined, spots = (v: unknown, name: string, max: number) => {
    if (!Array.isArray(v) || v.length > max || v.some((s: Spot) => !point(s?.lon, s?.lat) || typeof s.key !== "string" || !screen[s.key])) e.push(`${n}: place.${name} must be a list of up to ${max} items with key, lat and lon, and each key must be a text in screen`);
  };
  need(["country", "place"]);
  if (c.object !== undefined && (typeof c.object !== "string" || !c.object.trim() || c.object.length > 400)) e.push(`${n}: object must be text of up to 400 characters`);
  if (!Array.isArray(p?.countries) || !p.countries.length || p.countries.length > 12 || p.countries.some((x) => typeof x !== "string" || !/^[A-Z]{3}$/.test(x))) e.push(`${n}: place.countries must have 1 to 12 codes of three letters, such as IRQ`);
  if (!Array.isArray(p?.region) || p.region.length < 3 || p.region.length > 40 || p.region.some((x) => !Array.isArray(x) || !point(x[0], x[1]))) e.push(`${n}: place.region must have 3 to 40 points as [longitude, latitude]`);
  spots(p?.rivers, "rivers", 2); spots(p?.cities, "cities", 3);
  return e;
}
const spot = ({ key, lat, lon }: Spot) => ({ key, lat, lon });
/** Only the known fields of the real images. */
const real = (c: Scene) => (c.origin === "satellite" ? { place: { countries: c.place!.countries, region: c.place!.region.map(([a, b]): [number, number] => [a, b]), rivers: c.place!.rivers.map(spot), cities: c.place!.cities.map(spot) }, ...(c.object ? { object: c.object.trim() } : {}) } : c.origin === "museum" ? { piece: c.piece } : c.origin === "code" && c.globe ? { globe: { countries: c.globe.countries, lon: c.globe.lon, lat: c.globe.lat, pin: c.globe.pin, panel: c.globe.panel } } : {});

export function checkScript(v: unknown, origins: Origin[], base?: Script): Script {
  const errors: string[] = [], r = v as Script;
  const text = (x: unknown, name: string, max: number) => { if (typeof x !== "string" || !x.trim() || x.length > max) errors.push(`${name} must be text of up to ${max} characters`); };
  text(r.title, "title", 100); text(r.description, "description", 5000);
  if (!Array.isArray(r.tags) || r.tags.some((t) => typeof t !== "string")) errors.push("tags must be a list of texts");
  if (!Array.isArray(r.sources) || r.sources.some((f) => typeof f?.claim !== "string" || typeof f?.url !== "string")) errors.push("sources must be a list with claim and url");
  if (!Array.isArray(r.scenes) || !r.scenes.length || r.scenes.length > 80) errors.push("scenes must have 1 to 80 items");
  else {
    r.scenes.forEach((c, i) => {
      if (!/^[a-z][a-z0-9]{0,23}$/.test(c?.id)) errors.push(`scene ${i + 1}: id must be one lowercase word without accents`);
      text(c?.line, `scene ${i + 1}: line`, 1500); text(c?.visual, `scene ${i + 1}: visual`, 3000);
      if (!origins.includes(c?.origin)) errors.push(`scene ${i + 1}: origin accepts ${origins.join(", ")}`);
      if (typeof c?.screen !== "object" || !c.screen || Object.entries(c.screen).some(([k, t]) => !/^[a-z]\w{0,30}$/i.test(k) || typeof t !== "string" || t.length > 120)) errors.push(`scene ${i + 1}: screen must have simple keys and texts of up to 120 characters`);
      else if (!base) errors.push(...checkReal(c, i));
    });
    if (new Set(r.scenes.map((c) => c?.id)).size !== r.scenes.length) errors.push("there are scenes with the same id");
    if (base && !errors.length) base.scenes.forEach((b, i) => {
      const c = r.scenes[i];
      if (r.scenes.length !== base.scenes.length || c.id !== b.id || Object.keys(c.screen).sort().join() !== Object.keys(b.screen).sort().join()) errors.push(`scene ${b.id} must keep its position, id and screen keys`);
    });
  }
  if (errors.length) throw new Error([...new Set(errors)].join("; "));
  // Copies only the known fields.
  return { title: r.title.trim(), description: r.description.trim(), tags: r.tags, sources: base?.sources ?? r.sources.map(({ claim, url }) => ({ claim, url })), scenes: r.scenes.map((c, i) => ({ id: c.id, line: c.line.replace(/\s+/g, " ").trim(), visual: base?.scenes[i].visual ?? c.visual, origin: base?.scenes[i].origin ?? c.origin, screen: c.screen, ...real(base?.scenes[i] ?? c) })) };
}

/** Handwritten styles mark the key words of a text, as in "Water left *rich mud*". In any other style, the marks would show up on screen. */
export const plainTexts = (screen: Record<string, string>) => Object.fromEntries(Object.entries(screen).map(([k, t]) => [k, t.replace(/(^|[^\p{Script=Latin}\p{N}*])\*([^\s*](?:[^*]*[^\s*])?)\*(?![\p{Script=Latin}\p{N}*])/gu, "$1$2")]));
