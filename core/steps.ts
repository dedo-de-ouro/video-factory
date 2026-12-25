import fs from "node:fs";
import path from "node:path";
import { evaluate } from "../learning/score.ts";
import { platforms } from "../platforms/index.ts";
import { check, generateVideo } from "../composition/hyperframes.ts";
import { parseScene } from "../composition/scene.ts";
import { momentsOf, placeBefore } from "../composition/globe.ts";
import { linesOf, mediaFile, compose, objectFile, projectFolder } from "../composition/compose.ts";
import { buildMap, objectTime, unknownCountries } from "../composition/satellite.ts";
import { downloadPiece, findPiece, type Piece } from "../providers/museum.ts";
import { providers, separate } from "../providers/index.ts";
import { noteFor } from "./flow.ts";
import { getChannel } from "./registry.ts";
import { dataFolder, save, languages, readJson, videoFolder } from "./config.ts";
import { authorize, extractJson, askChecked, recordCost } from "./ai.ts";
import { readCharacter } from "./kit.ts";
import { atOnce, type Part } from "./progress.ts";
import { describeStyle } from "./styles.ts";
import { all } from "./database.ts";
import { formatsOf } from "./request.ts";
import { GLOBE_FORMAT, REAL_FORMAT, SCRIPT_FORMAT, checkGlobe, checkScript, plainTexts } from "./script.ts";
import { UsageError, type ReadyChannel, type Origin, type VideoRequest, type Gate, type Script, type Timings } from "./types.ts";
import { keyOf, inBatches, narrate } from "./voice.ts";

export interface Step { name: string; does: string; gate?: Gate; advance(id: string, p: VideoRequest, notify: (m: string) => void, part?: (p: Part) => void): Promise<string> }
const fileOf = (id: string, ...p: string[]) => path.join(videoFolder(id), ...p);
export const readScript = (id: string, language: string) => readJson<Script>(fileOf(id, `script.${language}.json`));
const correctionsFor = (id: string, step: string, scene?: string) => all<{ text: string }>("SELECT text FROM corrections WHERE video=? AND step=? AND text<>'' AND (scene IS NULL OR scene=?) ORDER BY id", id, step, scene ?? null).map((c) => c.text);
const asRequests = (l: string[]) => (l.length ? `\n\nCorrections requested by the person, from oldest to newest. Follow all of them:\n${l.map((x) => `- ${x}`).join("\n")}` : "");
export const EVERY: Origin[] = ["code", "satellite", "museum", "image", "video", "stock"];
const isReal = (o: Origin) => o === "satellite" || o === "museum";
export const originsOf = (p: VideoRequest): Origin[] => (p.scenes === "auto" ? EVERY.filter((o) => o === "code" || o === "satellite" || o === "museum" || !Object.values(providers[o])[0].ready() && (o === "stock" || p.limit_usd > 0)) : p.scenes === "satellite" ? ["satellite", "code", "museum"] : [p.scenes]);
/** Asks the map and the museum if what the script chose exists, while the AI can still choose again. Without internet, the scenes step finds out. */
export async function checkSources(r: Script, p: VideoRequest): Promise<Script> {
  const errors = await Promise.all(r.scenes.map(async (c) => {
    try {
      const codes = c.place?.countries ?? c.globe?.countries, unknown = codes ? await unknownCountries(codes) : [];
      if (unknown.length) return `scene ${c.id}: the map has no country with the code ${unknown.join(", ")}`;
      if (c.piece && !await findPiece(c.piece)) return `scene ${c.id}: the museum has no free picture for the object ${c.piece}. Choose one that you found in its catalog`;
    } catch { /* no answer: it isn't the script's fault */ }
    return null;
  }));
  if (p.scenes === "satellite" && r.scenes[0].origin !== "satellite") errors.push("the first scene must have the origin satellite");
  if (errors.some(Boolean)) throw new Error(errors.filter(Boolean).join("; "));
  return r;
}

/** Words written in the drawing take the place of captions, so the script chooses them. */
const WRITTEN = `In this style, the scenes with origin code have no captions: people read what is written in the drawing. In them, screen has one or two texts, "t1" and "t2", one for each moment of the scene. Each is a short sentence of 3 to 6 words, taken from what the line says at that moment, with its key words between asterisks, only one part in each text: "Water left *rich mud*". A satellite scene with "object" has one more text in screen, "hook": the whole surprise of the video in 2 to 5 words, written the same way. Describe in visual one large drawing for each text.`;

/** The globe is drawn by the factory: the script only says where it stops and what opens over it. */
const GLOBE = `In this style, one drawn globe runs under the whole video and travels from place to place. The factory draws the globe, the countries, the pin, the numbers and the words of the narration. In each scene with origin code:
- "globe" is where the camera stops. "countries": the countries of today to highlight, or an empty list to show the whole Earth. "lon" and "lat": the exact place the line is about, inside those countries. "pin": true to mark that point. Keep the same values in a row while the subject stays in one place; travel only when the story does.
- "panel" is what opens over it. "number": one big number, with "number" and "unit" in screen, and optionally "from" and "to", the ends of a line of time or distance. "drawing": an illustration, described in visual. "none": only the map, for arriving at a place.
- Open with the place, in at most 5 seconds. After that, most scenes have the panel drawing. Never two scenes with the panel none in a row.
- In a drawing, visual describes one clear picture without any text: the main thing up close, where it is, the light and one thing that moves. No maps or globes in it.
- screen has only "tag", a label of up to 34 characters with the place or the subject, "keys", with the 1 to 3 most important words of the line copied from it and separated by commas, and the texts of the number.`;

function checkWritten(r: Script) {
  const fits = (t: string) => t.length <= 50 && /^[^*]*\*[^*]+\*[^*]*$/.test(t);
  const wrong = r.scenes.filter((c) => c.origin === "code" && (!c.screen.t1 || Object.entries(c.screen).some(([k, t]) => !/^t[12]$/.test(k) || !fits(t)))).map((c) => c.id), opening = r.scenes.find((c) => c.object && !fits(c.screen.hook ?? ""));
  if (opening) throw new Error(`${opening.id}: with "object", screen needs "hook", with up to 50 characters and exactly one part between asterisks`);
  if (wrong.length) throw new Error(`${wrong.join(", ")}: screen needs "t1", and may have "t2", each with up to 50 characters and exactly one part between asterisks`);
  return r;
}

/** Who made each part, when it isn't the AI chosen for the step. */
export interface Authors { script?: string; scenes: Record<string, string>; drawings: Record<string, string> }
export const authorsOf = (id: string): Authors => { const f = fileOf(id, "authors.json"); return fs.existsSync(f) ? readJson<Authors>(f) : { scenes: {}, drawings: {} }; };
export const saveAuthors = (id: string, a: Authors) => save(fileOf(id, "authors.json"), a);

/** What a style asks from the script, besides the usual checks. */
export function checkForStyle(r: Script, channel: ReadyChannel) { if (channel.globe) checkGlobe(r); return channel.handwritten ? checkWritten(r) : r; }
const channelText = (p: VideoRequest, channel: ReadyChannel) => `Channel: ${channel.name}, from the group ${channel.group}. Tone: ${channel.tone}. Visual style: ${channel.visual}.${channel.character ? `\nRecurring character, for when a person of today is needed. The people of the story are themselves, with the clothes of their place and time, and visual says who each person is: ${channel.character}` : ""}\nChannel rules:\n${channel.rules.map((x) => `- ${x}`).join("\n")}\n\nTopic: ${p.topic}\nDuration: ${p.duration} seconds, about ${Math.round(p.duration * 2.4)} spoken words in total.\nWrite the script in this language: ${languages()[p.languages[0]].name}.`;
const styleText = (channel: ReadyChannel) => `${channel.handwritten ? `\n${WRITTEN}` : ""}${channel.globe ? `\n${GLOBE}\n${GLOBE_FORMAT}` : ""}`;
/** Writes the script. "again" is a script to be rewritten with the same facts, which needs no web search. */
export async function writeScript(id: string, p: VideoRequest, corrections: string[], current: string, again = false): Promise<Script> {
  const channel = getChannel(p.channel, true, p.style), origins = originsOf(p);
  return askChecked({
    video: id, request: p, step: "script", role: "script", skill: "script", search: !again,
    message: `${channelText(p, channel)}\nAllowed scene origins: ${origins.join(", ")}.${styleText(channel)}${noteFor(p, "script")}${current ? again ? `\n\nThe person wants another version of the script below. Write it again in your own way, with other words and a better flow. You can't search the web now: use only its facts and keep its sources.\n${current}` : `\n\nCurrent script, to be corrected:\n${current}` : ""}${asRequests(corrections)}\n\nReply only with a JSON object in this format:\n${SCRIPT_FORMAT}${origins.some(isReal) ? `\n${REAL_FORMAT}` : ""}${p.scenes === "satellite" ? "\nThe first scene must be a satellite one." : ""}`,
  }, (t) => checkSources(checkForStyle(checkScript(extractJson(t), origins), channel), p));
}
/** Another way of saying one scene. The rest of the script stays as it is. */
export async function writeLine(id: string, p: VideoRequest, r: Script, scene: string, reason: string): Promise<Script> {
  const channel = getChannel(p.channel, true, p.style), c = r.scenes.find((x) => x.id === scene)!;
  return askChecked({
    video: id, request: p, step: "script", role: "script", skill: "script",
    message: `${channelText(p, channel)}${styleText(channel)}${noteFor(p, "script")}\n\nThe script is ready. The person wants another version of only one scene, "${scene}":\n${JSON.stringify(r, null, 2)}\n\nWrite that scene again in your own way. It must follow the scene before and lead to the next one, with a similar length. You can't search the web now: use only facts already in the script.${asRequests(reason ? [reason] : [])}\n\nReply only with this JSON object, keeping the keys of screen: ${JSON.stringify({ line: "...", screen: c.screen })}`,
  }, (t) => {
    const x = extractJson(t) as { line?: string; screen?: Record<string, string> };
    if (!x.screen || typeof x.screen !== "object" || Object.keys(x.screen).sort().join() !== Object.keys(c.screen).sort().join()) throw new Error(`screen must have only these keys: ${Object.keys(c.screen).join(", ")}`);
    return checkForStyle(checkScript({ ...r, scenes: r.scenes.map((s) => (s.id === scene ? { ...s, line: x.line, screen: x.screen } : s)) }, EVERY), channel);
  });
}

const script: Step = {
  name: "script", does: "Researches and writes the script", gate: "script",
  async advance(id, p) {
    const file = fileOf(id, `script.${p.languages[0]}.json`), corrections = correctionsFor(id, "script");
    const r = await writeScript(id, p, corrections, corrections.length && fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "");
    save(file, r); saveAuthors(id, { script: p.providers.script, scenes: {}, drawings: {} });
    return `${r.scenes.length} scenes, ${r.sources.length} sources`;
  },
};

const translation: Step = {
  name: "translation", does: "Adapts the script to the other languages",
  async advance(id, p) {
    const base = readScript(id, p.languages[0]), corrections = correctionsFor(id, "translation");
    await inBatches(p.languages.slice(1), 2, async (i) => {
      const file = fileOf(id, `script.${i}.json`), key = keyOf(base, corrections, p.providers.translation, ...(p.notes?.translation ? [p.notes.translation] : [])), stamp = fileOf(id, `script.${i}.key.json`);
      if (fs.existsSync(stamp) && readJson<{ key: string }>(stamp).key === key) return;
      save(file, await askChecked({
        video: id, request: p, step: "translation", role: "translation", skill: "translation",
        message: `Adapt from ${languages()[p.languages[0]].name} to ${languages()[i].name}. Reply only with the complete JSON object, in the same format.${noteFor(p, "translation")}${asRequests(corrections)}\n\n${JSON.stringify(base, null, 2)}`,
      }, (t) => checkScript(extractJson(t), EVERY, base)));
      save(stamp, { key });
    });
    return p.languages.length > 1 ? p.languages.slice(1).join(", ") : "only one language";
  },
};

const voice: Step = {
  name: "voice", does: "Narrates and creates the captions",
  async advance(id, p, notify) {
    const d: string[] = [];
    for (const i of p.languages) { notify(`narrating in ${i}`); await narrate(id, p, i, readScript(id, i)); d.push(`${i} ${readJson<Timings>(fileOf(id, "voice", i, "timings.json")).duration.toFixed(1)} s`); }
    return d.join(", ");
  },
};

/** Expected cost of the paid scenes still missing. Null becomes a count in "unknown", not a guess. */
export async function estimateMedia(id: string, p: VideoRequest) {
  const r = readScript(id, p.languages[0]);
  let usd = 0, unknown = 0, paidCount = 0;
  for (const c of r.scenes) if (c.origin === "image" || c.origin === "video") for (const f of formatsOf(p)) {
    if (fs.existsSync(mediaFile(id, c.id, f, c.origin))) continue;
    const { provider, model = "" } = separate(p.providers[c.origin]);
    const e = await providers[c.origin][provider].estimate({ model, format: f, seconds: c.line.split(/\s+/).length / 2.4 });
    paidCount++; if (e === null) unknown++; else usd += e;
  }
  return { usd, unknown, paidCount };
}

/** What drawing a scene needs, the same for all of them. */
interface Studio { channel: ReadyChannel; r: Script; t: Timings; cast: string }
export async function openStudio(id: string, p: VideoRequest, notify: (m: string) => void = () => {}): Promise<Studio> {
  const channel = getChannel(p.channel, true, p.style), language = p.languages[0], r = readScript(id, language), t = readJson<Timings>(fileOf(id, "voice", language, "timings.json"));
  // Scenes are drawn apart. Without one drawing for all of them, the character would change from scene to scene.
  let cast = "";
  if (channel.character && r.scenes.some((c) => c.origin === "code")) {
    const file = path.join(dataFolder(), "characters", `${keyOf(channel.character, channel.visual, channel.guide, channel.colors)}.svg`);
    if (!fs.existsSync(file)) {
      notify("drawing the character");
      save(file, await askChecked({ video: id, request: p, step: "scenes", role: "scenes", skill: "character", message: `Character sheet: ${channel.character}\n${describeStyle(channel)}\n\nReply with a single <svg viewBox="0 0 400 800">, with up to 12,000 characters and nothing else. Use only g, path, circle, ellipse, rect, line, polyline and polygon, with colors in attributes. No ids, gradients, comments or text.` }, readCharacter));
    }
    cast = `\nRecurring character. When the requested visual asks for this character, or for a person of today without saying who, copy this drawing and pose or animate its groups. Keep the same face, hair, clothes, proportions and colors. The people of the story are never this character: a king, a worker, a crowd of the past or anyone with a name has another face, other hair and the clothes of their own place and time, in the same style.\n${fs.readFileSync(file, "utf8")}`;
  }
  return { channel, r, t, cast };
}
/** Every other drawing has its words at the top. */
const wordsOf = (r: Script, i: number) => (r.scenes.slice(0, i).filter((c) => c.origin === "code").length % 2 ? "above" : "below");
/** The scene in the reply, with its id filled in where the AI left the placeholder of the instructions. */
export const onlyHtml = (reply: string, id: string) => { const html = (reply.match(/```(?:html)?\s*\n([\s\S]*?)```/)?.[1] ?? reply).replace(/<!-- words: \w+ -->/g, "").replaceAll("{{ID}}", id).trim(); parseScene(html, id); return html; };
/** Asks for the drawing of one scene and returns its HTML. */
export function drawScene(id: string, p: VideoRequest, { channel, r, t, cast }: Studio, i: number, current: string, extra = ""): Promise<string> {
  const c = r.scenes[i], { start, end } = t.scenes[i];
  const lines = t.captions.filter((l) => l.start >= start - 1e-6 && l.start < end - 1e-6), f = lines.map((l) => `${(l.start - start).toFixed(2)}s "${l.text}"`).join("\n");
  return askChecked({
    video: id, request: p, step: "scenes", role: "scenes", skill: "scene",
    message: `ID: ${c.id}\nChannel: ${channel.name}, from the group ${channel.group}. ${describeStyle(channel, wordsOf(r, i))}${cast}${noteFor(p, "scenes")}\nScene ${i + 1} of ${r.scenes.length}. Previous: ${r.scenes[i - 1]?.visual ?? "none"}\n\nRequested visual: ${c.visual}\nDuration: ${(end - start).toFixed(2)} s${channel.globe ? `\nThe panel opens at ${momentsOf(c.globe!, placeBefore(r, i), end - start, lines.map((l) => ({ start: l.start - start }))).opens!.toFixed(2)} s. Start the movement there; before that nobody sees it.` : ""}\nLines:\n${f}\n${channel.globe ? "" : `On-screen texts: ${JSON.stringify(channel.handwritten ? c.screen : plainTexts(c.screen))}`}${current ? `\n\nCurrent scene, to be corrected:\n${current}` : ""}${asRequests(correctionsFor(id, "scenes", c.id))}${extra}`,
  }, (txt) => `${channel.handwritten ? `<!-- words: ${wordsOf(r, i)} -->\n` : ""}${onlyHtml(txt, c.id)}`);
}
/** What the hook is about, filling the frame before the satellite. */
function drawObject(id: string, p: VideoRequest, { channel, r, t, cast }: Studio, i: number, current: string, extra = ""): Promise<string> {
  const c = r.scenes[i], name = `${c.id}-object`, lines = linesOf(t, i), until = objectTime(lines, t.scenes[i].end - t.scenes[i].start);
  return askChecked({
    video: id, request: p, step: "scenes", role: "scenes", skill: "scene",
    message: `ID: ${name}\nChannel: ${channel.name}, from the group ${channel.group}. ${describeStyle({ ...channel, globe: false }, "above")}${cast}${noteFor(p, "scenes")}\n\nThis is the first picture of the video, and it must make someone who is swiping stop. After it, the video cuts to the Earth seen from space.\nRequested visual: ${c.object}\nDuration: ${until.toFixed(2)} s\nLines:\n${lines.filter((l) => l.start < until - 1e-3).map((l) => `${l.start.toFixed(2)}s "${l.text}"`).join("\n")}\nOn-screen texts: ${JSON.stringify(c.screen.hook ? channel.handwritten ? { t1: c.screen.hook } : plainTexts({ t1: c.screen.hook }) : {})}${c.screen.hook ? ". The text starts at 0 s, before the voice says it: the hook must work without sound." : ""}\n\nIt fills the frame. At 0 s the object is already there, complete, huge and recognized at a glance, even if the style usually draws little by little: nothing that matters waits for the voice. Within the first second something visibly happens to it, and again every second or so: it grows closer, falls, piles up, breaks, moves a hand. The biggest change comes on the strongest word of the line.${current ? `\n\nCurrent scene, to be corrected:\n${current}` : ""}${asRequests(correctionsFor(id, "scenes", c.id))}${extra}`,
  }, (txt) => `${channel.handwritten ? "<!-- words: above -->\n" : ""}${onlyHtml(txt, name)}`);
}
export const problemsFound = (l: { format?: string; message: string; tip: string }[]) => `\n\nThe automatic check found these problems. Fix the real ones and keep the rest:\n${[...new Set(l.map((x) => `- ${x.format ? `(${x.format}) ` : ""}${x.message} ${x.tip}`))].slice(0, 12).join("\n")}`;
/** A drawing the person chose stays while what it shows is the same, whoever draws the others. */
export const chosenKey = (id: string, c: Script["scenes"][number]) => keyOf("chosen", c.line, c.visual, c.screen, correctionsFor(id, "scenes", c.id));

type Drawn = Pick<Studio, "channel" | "r" | "t">;
/** Changes when anything the scene was made from changes. */
function sceneKey(id: string, p: VideoRequest, { channel, r, t }: Drawn, i: number) {
  const c = r.scenes[i], { start, end } = t.scenes[i];
  // The opening has a stamp of its own.
  const { hook: _, ...names } = c.screen;
  return keyOf(c.origin, c.visual, c.origin === "satellite" ? names : c.screen, c.origin === "code" ? [c.line, end - start, p.providers.scenes, channel.visual, channel.guide, channel.colors, channel.character, ...(p.notes?.scenes ? [p.notes.scenes] : []), ...(channel.handwritten ? [true] : []), ...(c.globe ? [c.globe.panel, i ? placeBefore(r, i) : null, c.globe] : [])] : isReal(c.origin) ? [c.place, c.piece] : c.origin === "stock" ? "" : p.providers[c.origin as "image" | "video"], correctionsFor(id, "scenes", c.id));
}
/** The opening drawn before a satellite scene, which has a stamp of its own. */
const openingKey = (id: string, p: VideoRequest, { channel, r, t }: Drawn, i: number) => { const c = r.scenes[i]; return keyOf("object", c.object, c.screen.hook ?? "", c.line, t.scenes[i].end - t.scenes[i].start, p.providers.scenes, channel.visual, channel.guide, channel.colors, p.notes?.scenes ?? "", correctionsFor(id, "scenes", c.id)); };
const openingChosen = (id: string, c: Script["scenes"][number]) => keyOf("chosen", c.object, c.screen.hook ?? "", c.line, correctionsFor(id, "scenes", c.id));
interface Stamp { key: string; chosen?: string }
const stampOf = (id: string, name: string) => { const f = fileOf(id, "scenes", `${name}.key.json`); return fs.existsSync(f) ? readJson<Stamp>(f) : null; };
export const drawnFor = (id: string, p: VideoRequest): Drawn => ({ channel: getChannel(p.channel, true, p.style), r: readScript(id, p.languages[0]), t: readJson<Timings>(fileOf(id, "voice", p.languages[0], "timings.json")) });
/** Small slips are only warnings; these stop the video. */
const isBroken = (x: { serious: boolean; code: string }) => x.serious && !/overlap|occluded|overflow|contrast|safe_zone/.test(x.code);
/** The ids of the scenes that stopped the video in the last check. */
function brokenScenes(id: string): Set<string> {
  const f = fileOf(id, "check.json");
  return new Set(fs.existsSync(f) ? readJson<{ scene?: string; serious: boolean; code: string }[]>(f).filter(isBroken).map((x) => x.scene ?? "") : []);
}
export interface SceneState { id: string; line: string; ready: boolean; drawn: boolean; ai: string }
/** Each scene with what it already has. "drawn" ones come from an AI, so another one can draw them. "over" is when the step is done, and a style changed since then doesn't undo it. */
export function sceneStates(id: string, p: VideoRequest, over: boolean): SceneState[] {
  const first = fileOf(id, `script.${p.languages[0]}.json`); if (!fs.existsSync(first)) return [];
  const { scenes: list } = readJson<Script>(first), authors = authorsOf(id), broken = brokenScenes(id);
  let studio: Drawn | null = null; try { studio = drawnFor(id, p); } catch { /* not narrated yet */ }
  return list.map((c, i) => {
    const drawn = c.origin === "code" && !(studio?.channel.globe && c.globe?.panel !== "drawing"), last = stampOf(id, c.id);
    // A script that was changed leaves the times of the old one until the voice is recorded again.
    const same = Boolean(studio && studio.t.scenes[i]?.id === c.id && last && (last.key === sceneKey(id, p, studio, i) || last.chosen === chosenKey(id, c)));
    const ready = drawn ? same && fs.existsSync(fileOf(id, "scenes", `${c.id}.html`)) : c.origin === "code" ? Boolean(studio) : same;
    return { id: c.id, line: c.line, ready: over || (ready && !broken.has(c.id) && !broken.has(`${c.id}-object`)), drawn, ai: authors.drawings[c.id] ?? p.providers.scenes };
  });
}
/** Keeps the scenes already drawn when another AI takes over the rest. The ones that broke the video are drawn again. */
export function keepDrawings(id: string, p: VideoRequest) {
  const studio = drawnFor(id, p), authors = authorsOf(id), broken = brokenScenes(id);
  studio.r.scenes.forEach((c, i) => {
    const opening = c.object ? stampOf(id, `${c.id}-object`) : null;
    if (opening && !broken.has(`${c.id}-object`) && fs.existsSync(objectFile(id, c.id)) && opening.key === openingKey(id, p, studio, i)) save(fileOf(id, "scenes", `${c.id}-object.key.json`), { key: opening.key, chosen: openingChosen(id, c) });
    if (broken.has(c.id)) { fs.rmSync(fileOf(id, "scenes", `${c.id}.key.json`), { force: true }); return; }
    const stamp = fileOf(id, "scenes", `${c.id}.key.json`), key = sceneKey(id, p, studio, i);
    if (c.origin !== "code" || !fs.existsSync(stamp) || !fs.existsSync(fileOf(id, "scenes", `${c.id}.html`)) || readJson<{ key: string }>(stamp).key !== key) return;
    save(stamp, { key, chosen: chosenKey(id, c) }); authors.drawings[c.id] ??= p.providers.scenes;
  });
  saveAuthors(id, authors);
}

/** Takes the drawings of a finished step as they are, so that changing one doesn't draw the others again because a style was edited since. */
export function settleDrawings(id: string, p: VideoRequest) {
  const studio = drawnFor(id, p);
  studio.r.scenes.forEach((c, i) => {
    const own = stampOf(id, c.id), opening = stampOf(id, `${c.id}-object`);
    if (own && c.origin === "code") save(fileOf(id, "scenes", `${c.id}.key.json`), { ...own, key: sceneKey(id, p, studio, i) });
    if (opening && c.object) save(fileOf(id, "scenes", `${c.id}-object.key.json`), { ...opening, key: openingKey(id, p, studio, i) });
  });
}

const scenes: Step = {
  name: "scenes", does: "Creates the scenes and checks the composition",
  async advance(id, p, notify, part = () => {}) {
    const studio = await openStudio(id, p, notify), { channel, r, t } = studio, language = p.languages[0];
    fs.mkdirSync(fileOf(id, "scenes"), { recursive: true });
    const buildScene = async (i: number, extra = "") => {
      const c = r.scenes[i], file = fileOf(id, "scenes", `${c.id}.html`);
      save(file, await drawScene(id, p, studio, i, fs.existsSync(file) && (extra || correctionsFor(id, "scenes", c.id).length) ? fs.readFileSync(file, "utf8") : "", extra));
    };
    const buildObject = async (i: number, extra = "") => {
      const c = r.scenes[i], file = objectFile(id, c.id);
      save(file, await drawObject(id, p, studio, i, fs.existsSync(file) && (extra || correctionsFor(id, "scenes", c.id).length) ? fs.readFileSync(file, "utf8") : "", extra));
    };
    /** The object has its own stamp, so that a new one doesn't download the map again. */
    const makeObject = async (c: Script["scenes"][number], i: number) => {
      const stamp = fileOf(id, "scenes", `${c.id}-object.key.json`), key = openingKey(id, p, studio, i), last = stampOf(id, `${c.id}-object`);
      if (last && fs.existsSync(objectFile(id, c.id)) && (last.key === key || last.chosen === openingChosen(id, c))) return false;
      notify(`drawing the opening of ${c.id}`); await buildObject(i); save(stamp, { key }); return true;
    };
    /** True when the scene was made now, and not kept from before. */
    const make = async (c: Script["scenes"][number], i: number): Promise<boolean> => {
      const [ini, end] = [t.scenes[i].start, t.scenes[i].end], stamp = fileOf(id, "scenes", `${c.id}.key.json`);
      const key = sceneKey(id, p, studio, i);
      const last = fs.existsSync(stamp) ? readJson<{ key: string; chosen?: string }>(stamp) : null, same = last !== null && (last.key === key || last.chosen === chosenKey(id, c));
      // The factory draws the map and the numbers by itself.
      if (channel.globe && c.globe && c.globe.panel !== "drawing") return false;
      if (c.origin === "code") {
        if (same && fs.existsSync(fileOf(id, "scenes", `${c.id}.html`))) return false;
        notify(`building scene ${c.id}`); await buildScene(i);
        const a = authorsOf(id); if (a.drawings[c.id]) { delete a.drawings[c.id]; saveAuthors(id, a); }
      } else if (c.origin === "satellite" || c.origin === "museum") {
        for (const f of formatsOf(p)) {
          const output = mediaFile(id, c.id, f, c.origin);
          if (same && fs.existsSync(output)) continue;
          fs.rmSync(output, { force: true });
          notify(c.origin === "satellite" ? `building the map of ${c.id}` : `downloading the museum object of ${c.id}`);
          if (c.origin === "satellite") await buildMap(c.place!, f, output);
          else save(pieceFile(id, c.id), await downloadPiece(c.piece!, output));
        }
      } else for (const f of formatsOf(p)) {
        const output = mediaFile(id, c.id, f, c.origin);
        if (same && fs.existsSync(output)) continue;
        const name = c.origin === "stock" ? "pexels" : p.providers[c.origin], { provider, model = "" } = separate(name), target = providers[c.origin][provider], seconds = end - ini;
        // Marks the scene as its own before generating, so a crash halfway doesn't pay twice for the same format.
        if (!same && f === formatsOf(p)[0]) for (const g of formatsOf(p)) fs.rmSync(mediaFile(id, c.id, g, c.origin), { force: true });
        if (c.origin !== "stock") { authorize(id, p, await target.estimate({ model, format: f, seconds }), `Scene ${c.id} by ${name}`, name); }
        notify(`generating ${c.id} in ${f} by ${name}`);
        const cost = await target.generate({ description: c.origin === "stock" ? c.visual : `${c.visual}\nStyle: ${channel.visual}.${channel.character ? ` Recurring character, when a person of today appears without a name: ${channel.character}.` : ""} No text or logos.${asRequests(correctionsFor(id, "scenes", c.id))}`, format: f, model, seconds, output });
        recordCost(id, "scenes", name, cost.usd);
        save(stamp, { key });
      }
      if (!same) save(stamp, { key });
      return !same;
    };
    const count = { done: 0, made: 0, total: r.scenes.length }; part({ ...count });
    await inBatches(r.scenes, atOnce(p), async (c, i) => { const made = await make(c, i), object = c.origin === "satellite" && c.object ? await makeObject(c, i) : false; if (made || object) count.made++; count.done++; part({ ...count }); });

    // What an AI drew, and how to ask for it again. The longer names come first, because a problem goes to the first one that matches.
    const drawn = r.scenes.flatMap((c, i) => (c.origin === "code" ? [{ id: c.id, again: (extra: string) => buildScene(i, extra) }] : c.origin === "satellite" && c.object ? [{ id: `${c.id}-object`, again: (extra: string) => buildObject(i, extra) }] : []));
    const ids = [...drawn.filter((d) => d.id.endsWith("-object")).map((d) => d.id), ...r.scenes.map((c) => c.id)], formats = formatsOf(p);
    const refresh = async () => (await inBatches(formats, 1, async (f) => (await check(await compose(id, p, language, f), f, ids)).map((a) => ({ ...a, format: f })))).flat();
    notify("checking the composition");
    let findings = await refresh();
    const withError = drawn.map((d) => ({ ...d, a: findings.filter((x) => x.serious && x.scene === d.id) })).filter((x) => x.a.length);
    if (withError.length) {
      notify(`fixing ${withError.map((x) => x.id).join(", ")}`);
      const before = new Map(withError.map((x) => [x.id, fs.readFileSync(fileOf(id, "scenes", `${x.id}.html`), "utf8")])), seriousOnes = findings.filter((x) => x.serious).length;
      await inBatches(withError, atOnce(p), ({ again, a }) => again(problemsFound(a)));
      const after = await refresh();
      // Only keeps the fix if it made things better.
      if (after.filter((x) => x.serious).length <= seriousOnes) findings = after;
      else { for (const [c, h] of before) save(fileOf(id, "scenes", `${c}.html`), h); await refresh(); }
    }
    save(fileOf(id, "check.json"), findings);
    const broken = findings.filter(isBroken);
    if (broken.length) throw new Error(`Some scenes are broken: ${broken.slice(0, 3).map((x) => `${x.scene ?? "general"}: ${x.message}`).join("; ")}`);
    return `${r.scenes.length} scenes, ${findings.filter((x) => x.serious).length} warnings to look at in the preview`;
  },
};

const preview: Step = {
  name: "preview", does: "Renders the quick preview", gate: "preview",
  async advance(id, p, notify) {
    await inBatches(formatsOf(p), 2, async (f) => { notify(`preview in ${f}`); await generateVideo(await compose(id, p, p.languages[0], f), fileOf(id, "preview", `${f.replace(":", "x")}.mp4`), true); });
    return fileOf(id, "preview");
  },
};

export const finalFile = (id: string, language: string, format: string) => fileOf(id, "final", `${language}-${format.replace(":", "x")}.mp4`);
const generate: Step = {
  name: "generate", does: "Renders the final videos",
  async advance(id, p, notify) {
    const list = p.languages.flatMap((i) => formatsOf(p).map((f) => ({ i, f })));
    await inBatches(list, 2, async ({ i, f }) => { notify(`final video ${i} in ${f}`); await generateVideo(await compose(id, p, i, f), finalFile(id, i, f)); });
    return `${p.languages.length * formatsOf(p).length} videos`;
  },
};

const score: Step = { name: "score", does: "Checks the technical side and gives the score", gate: "publishing", advance: (id, p, notify) => evaluate(id, p, notify) };

const pieceFile = (id: string, scene: string) => fileOf(id, "scenes", `${scene}.piece.json`);
/** Where the real images came from, for the public description. */
const imageCredits = (id: string, r: Script) => [...new Set(r.scenes.flatMap((c) => {
  if (c.origin === "satellite") return ["NASA Blue Marble, Natural Earth"];
  if (c.origin !== "museum" || !fs.existsSync(pieceFile(id, c.id))) return [];
  const x = readJson<Piece>(pieceFile(id, c.id));
  return [`${x.title}, Cleveland Museum of Art: ${x.url}`];
}))];

/** What each platform needs, in one folder: the video, the captions and the texts. */
export function writeFiles(id: string, p: VideoRequest, only: string[]) {
  for (const d of only) for (const i of p.languages) {
    const target = platforms[d], r = readScript(id, i), folder = fileOf(id, "publish", d, i);
    fs.mkdirSync(folder, { recursive: true });
    fs.copyFileSync(finalFile(id, i, target.format), path.join(folder, "video.mp4"));
    fs.copyFileSync(fileOf(id, "voice", i, "captions.srt"), path.join(folder, "captions.srt"));
    const credits = imageCredits(id, r), lang = i.slice(0, 2);
    const sources = (r.sources.length ? `\n\n${{ pt: "Fontes", en: "Sources", es: "Fuentes" }[lang] ?? "Sources"}:\n${r.sources.map((f) => `- ${f.claim}: ${f.url}`).join("\n")}` : "") + (credits.length ? `\n\n${{ pt: "Imagens", en: "Images", es: "Imágenes" }[lang] ?? "Images"}:\n${credits.map((x) => `- ${x}`).join("\n")}` : ""), tags = r.tags.map((t) => `#${t.replace(/[^\p{L}\p{N}]/gu, "")}`).filter((t) => t.length > 1).join(" ");
    const desc = `${r.description}\n\n${tags}`, full = desc + sources;
    save(path.join(folder, "title.txt"), r.title.slice(0, target.title));
    save(path.join(folder, "description.txt"), (full.length <= target.description ? full : desc).slice(0, target.description));
    save(path.join(folder, "before-publishing.txt"), target.notices.join("\n"));
  }
}
const files: Step = {
  name: "files", does: "Prepares the files for each platform",
  async advance(id, p) { writeFiles(id, p, p.platforms); return fileOf(id, "publish"); },
};

export const steps: Step[] = [script, translation, voice, scenes, preview, generate, score, files];
export function findStep(name: string) {
  const e = steps.find((x) => x.name === name);
  if (!e) throw new UsageError(`Step "${name}" doesn't exist. Steps: ${steps.map((x) => x.name).join(", ")}`);
  return e;
}
export { projectFolder };
