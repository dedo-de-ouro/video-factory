import fs from "node:fs";
import path from "node:path";
import { evaluate } from "../learning/score.ts";
import { platforms } from "../platforms/index.ts";
import { check, generateVideo } from "../composition/hyperframes.ts";
import { parseScene } from "../composition/scene.ts";
import { mediaFile, compose, projectFolder } from "../composition/compose.ts";
import { buildMap, unknownCountries } from "../composition/satellite.ts";
import { downloadPiece, findPiece, type Piece } from "../providers/museum.ts";
import { providers, separate } from "../providers/index.ts";
import { getChannel } from "./registry.ts";
import { dataFolder, save, languages, readJson, videoFolder } from "./config.ts";
import { authorize, extractJson, askChecked, recordCost } from "./ai.ts";
import { readCharacter } from "./kit.ts";
import type { Part } from "./progress.ts";
import { describeStyle } from "./styles.ts";
import { all } from "./database.ts";
import { formatsOf } from "./request.ts";
import { REAL_FORMAT, SCRIPT_FORMAT, checkScript } from "./script.ts";
import { UsageError, type Origin, type VideoRequest, type Gate, type Script, type Timings } from "./types.ts";
import { keyOf, inBatches, narrate } from "./voice.ts";

export interface Step { name: string; does: string; gate?: Gate; advance(id: string, p: VideoRequest, notify: (m: string) => void, part?: (p: Part) => void): Promise<string> }
const fileOf = (id: string, ...p: string[]) => path.join(videoFolder(id), ...p);
export const readScript = (id: string, language: string) => readJson<Script>(fileOf(id, `script.${language}.json`));
const correctionsFor = (id: string, step: string, scene?: string) => all<{ text: string }>("SELECT text FROM corrections WHERE video=? AND step=? AND text<>'' AND (scene IS NULL OR scene=?) ORDER BY id", id, step, scene ?? null).map((c) => c.text);
const asRequests = (l: string[]) => (l.length ? `\n\nCorrections requested by the person, from oldest to newest. Follow all of them:\n${l.map((x) => `- ${x}`).join("\n")}` : "");
const EVERY: Origin[] = ["code", "satellite", "museum", "image", "video", "stock"];
const isReal = (o: Origin) => o === "satellite" || o === "museum";
const originsOf = (p: VideoRequest): Origin[] => (p.scenes === "auto" ? EVERY.filter((o) => o === "code" || o === "satellite" || o === "museum" || !Object.values(providers[o])[0].ready() && (o === "stock" || p.limit_usd > 0)) : p.scenes === "satellite" ? ["satellite", "code", "museum"] : [p.scenes]);
/** Asks the map and the museum if what the script chose exists, while the AI can still choose again. Without internet, the scenes step finds out. */
async function checkSources(r: Script, p: VideoRequest): Promise<Script> {
  const errors = await Promise.all(r.scenes.map(async (c) => {
    try {
      const unknown = c.place ? await unknownCountries(c.place.countries) : [];
      if (unknown.length) return `scene ${c.id}: the map has no country with the code ${unknown.join(", ")}`;
      if (c.piece && !await findPiece(c.piece)) return `scene ${c.id}: the museum has no free picture for the object ${c.piece}. Choose one that you found in its catalog`;
    } catch { /* no answer: it isn't the script's fault */ }
    return null;
  }));
  if (p.scenes === "satellite" && r.scenes[0].origin !== "satellite") errors.push("the first scene must have the origin satellite");
  if (errors.some(Boolean)) throw new Error(errors.filter(Boolean).join("; "));
  return r;
}

const script: Step = {
  name: "script", does: "Researches and writes the script", gate: "script",
  async advance(id, p) {
    const channel = getChannel(p.channel, true, p.style), language = p.languages[0], file = fileOf(id, `script.${language}.json`), corrections = correctionsFor(id, "script"), origins = originsOf(p);
    const current = corrections.length && fs.existsSync(file) ? `\n\nCurrent script, to be corrected:\n${fs.readFileSync(file, "utf8")}` : "";
    const r = await askChecked({
      video: id, request: p, step: "script", role: "script", skill: "script", search: true,
      message: `Channel: ${channel.name}, from the group ${channel.group}. Tone: ${channel.tone}. Visual style: ${channel.visual}.${channel.character ? `\nRecurring character, to be used whenever a person is needed: ${channel.character}` : ""}\nChannel rules:\n${channel.rules.map((x) => `- ${x}`).join("\n")}\n\nTopic: ${p.topic}\nDuration: ${p.duration} seconds, about ${Math.round(p.duration * 2.4)} spoken words in total.\nWrite the script in this language: ${languages()[language].name}.\nAllowed scene origins: ${origins.join(", ")}.${current}${asRequests(corrections)}\n\nReply only with a JSON object in this format:\n${SCRIPT_FORMAT}${origins.some(isReal) ? `\n${REAL_FORMAT}` : ""}${p.scenes === "satellite" ? "\nThe first scene must be a satellite one." : ""}`,
    }, (t) => checkSources(checkScript(extractJson(t), origins), p));
    save(file, r);
    return `${r.scenes.length} scenes, ${r.sources.length} sources`;
  },
};

const translation: Step = {
  name: "translation", does: "Adapts the script to the other languages",
  async advance(id, p) {
    const base = readScript(id, p.languages[0]), corrections = correctionsFor(id, "translation");
    await inBatches(p.languages.slice(1), 2, async (i) => {
      const file = fileOf(id, `script.${i}.json`), key = keyOf(base, corrections, p.providers.translation), stamp = fileOf(id, `script.${i}.key.json`);
      if (fs.existsSync(stamp) && readJson<{ key: string }>(stamp).key === key) return;
      save(file, await askChecked({
        video: id, request: p, step: "translation", role: "translation", skill: "translation",
        message: `Adapt from ${languages()[p.languages[0]].name} to ${languages()[i].name}. Reply only with the complete JSON object, in the same format.${asRequests(corrections)}\n\n${JSON.stringify(base, null, 2)}`,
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

const scenes: Step = {
  name: "scenes", does: "Creates the scenes and checks the composition",
  async advance(id, p, notify, part = () => {}) {
    const channel = getChannel(p.channel, true, p.style), language = p.languages[0], r = readScript(id, language), t = readJson<Timings>(fileOf(id, "voice", language, "timings.json"));
    fs.mkdirSync(fileOf(id, "scenes"), { recursive: true });
    // Scenes are drawn apart. Without one drawing for all of them, the character would change from scene to scene.
    let cast = "";
    if (channel.character && r.scenes.some((c) => c.origin === "code")) {
      const file = path.join(dataFolder(), "characters", `${keyOf(channel.character, channel.visual, channel.guide, channel.colors)}.svg`);
      if (!fs.existsSync(file)) {
        notify("drawing the character");
        save(file, await askChecked({ video: id, request: p, step: "scenes", role: "scenes", skill: "character", message: `Character sheet: ${channel.character}\n${describeStyle(channel)}\n\nReply with a single <svg viewBox="0 0 400 800">, with up to 12,000 characters and nothing else. Use only g, path, circle, ellipse, rect, line, polyline and polygon, with colors in attributes. No ids, gradients, comments or text.` }, readCharacter));
      }
      cast = `\nRecurring character. When a person appears in this scene, copy this drawing and pose or animate its groups. Keep the same face, hair, clothes, proportions and colors:\n${fs.readFileSync(file, "utf8")}`;
    }
    const buildScene = async (i: number, extra = "") => {
      const c = r.scenes[i], { start, end } = t.scenes[i], file = fileOf(id, "scenes", `${c.id}.html`);
      const f = t.captions.filter((l) => l.start >= start - 1e-6 && l.start < end - 1e-6).map((l) => `${(l.start - start).toFixed(2)}s "${l.text}"`).join("\n");
      const current = fs.existsSync(file) && (extra || correctionsFor(id, "scenes", c.id).length) ? `\n\nCurrent scene, to be corrected:\n${fs.readFileSync(file, "utf8")}` : "";
      save(file, await askChecked({
        video: id, request: p, step: "scenes", role: "scenes", skill: "scene",
        message: `ID: ${c.id}\nChannel: ${channel.name}, from the group ${channel.group}. ${describeStyle(channel)}${cast}\nScene ${i + 1} of ${r.scenes.length}. Previous: ${r.scenes[i - 1]?.visual ?? "none"}\n\nRequested visual: ${c.visual}\nDuration: ${(end - start).toFixed(2)} s\nLines:\n${f}\nOn-screen texts: ${JSON.stringify(c.screen)}${current}${asRequests(correctionsFor(id, "scenes", c.id))}${extra}`,
      }, (txt) => { const html = (txt.match(/```(?:html)?\s*\n([\s\S]*?)```/)?.[1] ?? txt).trim(); parseScene(html, c.id); return html; }));
    };
    /** True when the scene was made now, and not kept from before. */
    const make = async (c: Script["scenes"][number], i: number): Promise<boolean> => {
      const [ini, end] = [t.scenes[i].start, t.scenes[i].end], stamp = fileOf(id, "scenes", `${c.id}.key.json`);
      const key = keyOf(c.origin, c.visual, c.screen, c.origin === "code" ? [c.line, end - ini, p.providers.scenes, channel.visual, channel.guide, channel.colors, channel.character] : isReal(c.origin) ? [c.place, c.piece] : c.origin === "stock" ? "" : p.providers[c.origin as "image" | "video"], correctionsFor(id, "scenes", c.id));
      const same = fs.existsSync(stamp) && readJson<{ key: string }>(stamp).key === key;
      if (c.origin === "code") {
        if (same && fs.existsSync(fileOf(id, "scenes", `${c.id}.html`))) return false;
        notify(`building scene ${c.id}`); await buildScene(i);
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
        if (c.origin !== "stock") { authorize(id, p, await target.estimate({ model, format: f, seconds }), `Scene ${c.id} by ${name}`); }
        notify(`generating ${c.id} in ${f} by ${name}`);
        const cost = await target.generate({ description: c.origin === "stock" ? c.visual : `${c.visual}\nStyle: ${channel.visual}.${channel.character ? ` Recurring character, when a person appears: ${channel.character}.` : ""} No text or logos.${asRequests(correctionsFor(id, "scenes", c.id))}`, format: f, model, seconds, output });
        recordCost(id, "scenes", name, cost.usd);
        save(stamp, { key });
      }
      save(stamp, { key });
      return !same;
    };
    const count = { done: 0, made: 0, total: r.scenes.length }; part({ ...count });
    await inBatches(r.scenes, 3, async (c, i) => { if (await make(c, i)) count.made++; count.done++; part({ ...count }); });

    const ids = r.scenes.map((c) => c.id), formats = formatsOf(p);
    const refresh = async () => (await inBatches(formats, 1, async (f) => (await check(await compose(id, p, language, f), f, ids)).map((a) => ({ ...a, format: f })))).flat();
    notify("checking the composition");
    let findings = await refresh();
    const withError = r.scenes.map((c, i) => ({ c, i, a: findings.filter((x) => x.serious && x.scene === c.id) })).filter((x) => x.c.origin === "code" && x.a.length);
    if (withError.length) {
      notify(`fixing ${withError.map((x) => x.c.id).join(", ")}`);
      const before = new Map(withError.map((x) => [x.c.id, fs.readFileSync(fileOf(id, "scenes", `${x.c.id}.html`), "utf8")])), seriousOnes = findings.filter((x) => x.serious).length;
      await inBatches(withError, 3, ({ i, a }) => buildScene(i, `\n\nThe automatic check found these problems. Fix the real ones and keep the rest:\n${[...new Set(a.map((x) => `- (${x.format}) ${x.message} ${x.tip}`))].slice(0, 12).join("\n")}`));
      const after = await refresh();
      // Only keeps the fix if it made things better.
      if (after.filter((x) => x.serious).length <= seriousOnes) findings = after;
      else { for (const [c, h] of before) save(fileOf(id, "scenes", `${c}.html`), h); await refresh(); }
    }
    save(fileOf(id, "check.json"), findings);
    const broken = findings.filter((x) => x.serious && !/overlap|occluded|overflow|contrast|safe_zone/.test(x.code));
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
