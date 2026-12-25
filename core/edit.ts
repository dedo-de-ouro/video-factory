// What the person changes by hand in one video, and the other versions they ask from another AI.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { check } from "../composition/hyperframes.ts";
import { projectFolder } from "../composition/compose.ts";
import { providers, separate } from "../providers/index.ts";
import { review, saveReview, type Review } from "../learning/score.ts";
import { aiFor } from "./ais.ts";
import { save, readJson, videoFolder } from "./config.ts";
import { now, one, run, stock } from "./database.ts";
import { assertFree, listVideos, readRequest, rewind, stateOf } from "./factory.ts";
import { dropSolo, soloPicture, soloProject } from "./pictures.ts";
import { assertUnscheduled } from "./publish.ts";
import { getChannel, styleOf } from "./registry.ts";
import { formatsOf, prepareRequest } from "./request.ts";
import { asRequest, flowOf, readChanges } from "./flow.ts";
import { checkScript } from "./script.ts";
import { authorsOf, checkForStyle, chosenKey, drawScene, openStudio, problemsFound, readScript, saveAuthors, settleDrawings, writeLine, writeScript } from "./steps.ts";
import { UsageError, type Origin, type ReadyChannel, type Scene, type Script, type Timings, type VideoRequest } from "./types.ts";
import { inBatches } from "./voice.ts";

const EVERY: Origin[] = ["code", "satellite", "museum", "image", "video", "stock"];
const at = (id: string, ...p: string[]) => path.join(videoFolder(id), ...p);
const isText = (v: unknown): v is string => typeof v === "string";
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const hasScript = (id: string) => { if (!["done", "waiting"].includes(stateOf(id, "script"))) throw new UsageError("Wait for the script to be ready."); };

// ---------- Who does what, only in this video ----------
/** Steps already done keep what they have; the change counts from the next one on. */
export function configure(id: string, x: Record<string, unknown>) {
  const p = readRequest(id), held = isHeld(id), before = flowOf(p, held), f = readChanges(x, before), chosen = asRequest(f);
  const waits = (step: string) => stateOf(id, step) === "pending" || stateOf(id, step) === "error", need = (ok: boolean) => { if (!ok) throw new UsageError("This step was already done in this video. Ask for a change instead."); };
  const role = (r: "script" | "translation" | "scenes" | "review") => f.ais[r] !== before.ais[r] || f.notes[r] !== before.notes[r];
  need(!role("script") || waits("script")); need(!role("translation") || waits("translation")); need(!role("scenes") || waits("scenes")); need(!role("review") || waits("score"));
  need((f.style === before.style || waits("script")) && ((same(f.voices, before.voices) && f.pace === before.pace && f.pause === before.pause) || waits("voice")));
  // An AI that isn't registered keeps its place until the person picks another.
  const ais = Object.fromEntries(Object.entries(chosen.providers).filter(([r]) => f.ais[r as "script"] !== before.ais[r as "script"]));
  const next = prepareRequest({ ...p, ...chosen, style: f.style, providers: { ...p.providers, ...ais } }, true);
  run("UPDATE videos SET request=?, held=? WHERE id=?", JSON.stringify(next), f.ready === "wait" ? 1 : 0, id);
}
/** Another look for videos still waiting to be drawn. The script and the narration stay the same. All of them change, or none. */
export function restyle(ids: unknown, style: unknown) {
  if (!Array.isArray(ids) || !ids.length || ids.some((i) => !isText(i)) || new Set(ids).size !== ids.length) throw new UsageError("Send ids, a list of videos without repeats.");
  const chosen = isText(style) && style ? styleOf(style) : null;
  if (!isText(style) || (style && (!chosen || chosen.archived))) throw new UsageError("Choose a style from the list.");
  const videos = listVideos(), changes = (ids as string[]).flatMap((id) => {
    const v = videos.find((x) => x.id === id), p = v && readRequest(id);
    if (!v || !p || v.active || v.step !== "scenes" || !["pending", "error"].includes(v.status)) throw new UsageError("Only videos that are still waiting to be drawn can change style. Check the list again.");
    if ((p.style ?? "") === style) return [];
    const from = getChannel(p.channel, true, p.style), to = getChannel(p.channel, true, style);
    if (from.globe !== to.globe) throw new UsageError("The animated globe needs a script made for it, so these videos can't change to it or from it.");
    // Without captions, every drawing needs its own words, already in the script.
    if (to.handwritten && !from.handwritten) for (const l of p.languages) try { checkForStyle(readScript(id, l), to); } catch { throw new UsageError(`The script of "${v.title ?? p.topic}" has no words for a handwritten style. Choose another style for it.`); }
    return [{ id, request: JSON.stringify(prepareRequest({ ...p, style }, true)) }];
  });
  const db = stock(); db.exec("BEGIN IMMEDIATE");
  try { for (const c of changes) run("UPDATE videos SET request=? WHERE id=?", c.request, c.id); db.exec("COMMIT"); } catch (e) { db.exec("ROLLBACK"); throw e; }
}
/** A new voice or another translation, after the step was done. What comes after is made again where it changed. */
export function doAgain(id: string, x: Record<string, unknown>) {
  assertFree(id); assertUnscheduled(id);
  const p = readRequest(id), before = flowOf(p, isHeld(id)), done = (s: string) => ["done", "waiting"].includes(stateOf(id, s)), step = x.step === "voice" || x.step === "translation" ? x.step : null;
  if (!step) throw new UsageError("Choose what to do again: voice or translation.");
  if (!done(step) || (step === "translation" && p.languages.length < 2)) throw new UsageError("This step hasn't been done yet.");
  let next: VideoRequest;
  if (step === "voice") {
    const { voices = {}, pace = before.pace, pause = before.pause } = x, f = readChanges({ voices, pace, pause }, before);
    if (same([f.voices, f.pace, f.pause], [before.voices, before.pace, before.pause])) throw new UsageError("Choose another voice, pace or pause first.");
    next = { ...p, voices: f.voices, pace: f.pace, pause: f.pause };
  } else {
    const ai = aiFor(String(x.ai ?? "")), reason = isText(x.reason) ? x.reason.trim() : "";
    if (!ai) throw new UsageError("This AI isn't on the list.");
    if (reason.length > 4000) throw new UsageError("The correction can have up to 4000 characters.");
    if (ai.provider === p.providers.translation && !reason) throw new UsageError("Choose another AI, or say what to change.");
    next = { ...p, providers: { ...p.providers, translation: ai.provider } };
    if (reason) run("INSERT INTO corrections (video, step, scene, text, timestamp) VALUES (?,'translation',NULL,?,?)", id, reason, now());
  }
  run("UPDATE videos SET request=? WHERE id=?", JSON.stringify(prepareRequest(next, true)), id);
  // It was already sent to be created once, so it goes on without waiting again.
  if (done("scenes")) run("UPDATE videos SET held=0 WHERE id=?", id);
  rewind(id, step);
}
export const isHeld = (id: string) => Boolean(one<{ held: number }>("SELECT held FROM videos WHERE id=?", id)?.held);

// ---------- The script, by hand ----------
/** Fills in what a hand edit leaves out, instead of refusing it. */
function complete(scenes: Scene[], channel: ReadyChannel) {
  return scenes.map((c, i) => {
    const s = { ...c, screen: Object.fromEntries(Object.entries(c.screen ?? {}).filter(([, t]) => isText(t) && t.trim()).map(([k, t]) => [k, t.trim()])) };
    if (!isText(s.visual) || !s.visual.trim()) s.visual = s.line;
    if (!channel.globe || s.origin !== "code") return s;
    // On the globe, the big words must be in the line, and every scene needs a place.
    const near = [...scenes.slice(0, i).reverse(), ...scenes.slice(i + 1)].find((x) => x.globe), line = ` ${s.line.toLowerCase()} `;
    s.globe ??= near && { ...near.globe!, panel: "drawing" }; s.screen.tag ??= near?.screen.tag ?? "";
    const keys = (s.screen.keys ?? "").split(/[,、，]/).map((k) => k.trim()).filter((k) => k && line.includes(k.toLowerCase()));
    s.screen.keys = keys.join(", ") || [...s.line.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => m[0]).sort((a, b) => b.length - a.length)[0] || "";
    return s;
  });
}
/** Saves what the person wrote, and goes back only as far as needed. "drawings" are scenes whose other version was chosen. */
export function saveScript(id: string, x: Record<string, unknown>): { again: boolean } {
  assertFree(id); hasScript(id);
  const p = readRequest(id), channel = getChannel(p.channel, true, p.style), file = at(id, `script.${p.languages[0]}.json`), old = readScript(id, p.languages[0]), sent = x.script as Script;
  if (typeof sent !== "object" || !sent || !Array.isArray(sent.scenes) || sent.scenes.some((c) => typeof c !== "object" || !c)) throw new UsageError("Send the script with its scenes.");
  sent.scenes.forEach((c, i) => { if (!isText(c.line) || !c.line.trim()) throw new UsageError(`Write what is said in scene ${i + 1}.`); });
  if (!isText(sent.title) || !sent.title.trim() || !isText(sent.description) || !sent.description.trim()) throw new UsageError("The title and the description can't be empty.");
  let r: Script;
  try { r = checkScript({ ...sent, scenes: complete(sent.scenes, channel) }, EVERY); } catch (e) { throw new UsageError(`The script can't be saved like this: ${(e as Error).message}`); }
  if (channel.handwritten) r.scenes.forEach((c, i) => { if (c.origin === "code" && (!c.screen.t1 || Object.values(c.screen).some((t) => t.length > 50))) throw new UsageError(`Scene ${i + 1} needs a text on the board, with up to 50 characters.`); });
  const drawings = (Array.isArray(x.drawings) ? x.drawings : []).map((d) => { const c = r.scenes.find((s) => s.id === d); if (!c || c.origin !== "code" || !fs.existsSync(tried(id, c.id))) throw new UsageError("The new drawing isn't here any more. Ask for it again."); return c; });
  const scenes = !same(r.scenes, old.scenes), texts = !same(r, old);
  if (!texts && !drawings.length) return { again: false };

  // The one before stays in the video's folder.
  save(at(id, "before", `script-${now().replace(/\D/g, "").slice(0, 14)}.json`), old);
  save(file, r);
  // What the person didn't like teaches the factory, like any correction.
  const learn = (step: string, scene: string | null, text: unknown) => { if (isText(text) && text.trim() && text.length <= 4000) run("INSERT INTO corrections (video, step, scene, text, timestamp) VALUES (?,?,?,?,?)", id, step, scene, text.trim(), now()); };
  for (const y of Array.isArray(x.reasons) ? x.reasons as { scene?: unknown; text?: unknown }[] : []) learn("script", isText(y?.scene) ? y.scene : null, y?.text);
  const authors = authorsOf(id), by = (typeof x.authors === "object" && x.authors ? x.authors : {}) as { script?: unknown; scenes?: Record<string, unknown> }, known = (v: unknown) => isText(v) && Object.hasOwn(providers.text, separate(v).provider) && v.length < 200;
  if (known(by.script)) { authors.script = by.script as string; authors.scenes = {}; }
  for (const [k, v] of Object.entries(by.scenes ?? {})) if (known(v) && r.scenes.some((c) => c.id === k)) authors.scenes[k] = v as string;
  if (drawings.length && !scenes && stateOf(id, "scenes") === "done") settleDrawings(id, p);
  for (const c of drawings) {
    const html = at(id, "scenes", `${c.id}.html`), chosen = readJson<{ ai: string; reason: string }>(tried(id, c.id, "json"));
    learn("scenes", c.id, chosen.reason);
    if (fs.existsSync(html)) save(at(id, "before", `${c.id}.html`), fs.readFileSync(html, "utf8"));
    save(html, fs.readFileSync(tried(id, c.id), "utf8")); save(at(id, "scenes", `${c.id}.key.json`), { key: "", chosen: chosenKey(id, c) });
    authors.drawings[c.id] = chosen.ai;
  }
  saveAuthors(id, authors);
  const t = getTry(id); if (t && t.state !== "working") dropTry(id);
  if (stateOf(id, "script") === "waiting") return { again: false };
  // Only the words around the video changed: it stays, and its files are written again.
  if (!scenes && !drawings.length) {
    const more = p.languages.length > 1, finished = stateOf(id, "files") === "done";
    rewind(id, [...(more ? ["translation"] : []), "files"]);
    return { again: more || finished };
  }
  // It was already sent to be created once, so it goes on without waiting again.
  if (stateOf(id, "scenes") === "done") run("UPDATE videos SET held=0 WHERE id=?", id);
  rewind(id, "translation");
  return { again: true };
}

// ---------- Another version, by another AI ----------
export interface Try { key: string; state: "working" | "ready" | "error"; what: "script" | "line" | "drawing" | "review"; scene: string | null; ai: string; name: string; reason: string; base: string; started: string; detail?: string; script?: Script; pictures?: string[]; review?: Review }
const working = new Map<string, string>();
const tried = (id: string, scene: string, kind = "html") => at(id, "try", `${scene}.${kind}`);
const baseOf = (r: Script) => crypto.createHash("sha256").update(JSON.stringify(r)).digest("hex").slice(0, 16);
/** What was asked last. One that was cut by closing the factory shows up as an error. */
export function getTry(id: string): Try | null {
  const f = at(id, "try", "try.json"); if (!fs.existsSync(f)) return null;
  const t = readJson<Try>(f);
  return t.state === "working" && working.get(id) !== t.key ? { ...t, state: "error", detail: "The factory closed before this was done. Ask for it again." } : t;
}
/** The videos having another version made now, and what of each. */
export const triesNow = () => [...working.keys()].flatMap((id): [string, Try["what"]][] => { const t = getTry(id); return t?.state === "working" ? [[id, t.what]] : []; });
export function dropTry(id: string) { readRequest(id); working.delete(id); fs.rmSync(at(id, "try", "try.json"), { force: true }); }

/** Makes the other version apart from the video, which only changes if the person keeps it. "script" is what is on the screen now. */
export function startTry(id: string, x: Record<string, unknown>): Promise<void> {
  const p = readRequest(id); hasScript(id);
  const what = x.what as Try["what"], scene = isText(x.scene) && x.scene ? x.scene : null, ai = aiFor(String(x.ai ?? "")), reason = isText(x.reason) ? x.reason.trim() : "";
  if (!["script", "line", "drawing", "review"].includes(what)) throw new UsageError("Choose what to try again: script, line, drawing or review.");
  if (!ai) throw new UsageError("This AI isn't on the list.");
  if (reason.length > 4000) throw new UsageError("The correction can have up to 4000 characters.");
  if (getTry(id)?.state === "working") throw new UsageError("Another version is already being made for this video.");
  const channel = getChannel(p.channel, true, p.style), saved = readScript(id, p.languages[0]);
  // The drawings follow the recorded voice, so they start from what is saved.
  let r = saved;
  if ((what === "script" || what === "line") && x.script) try { r = checkScript({ ...(x.script as Script), scenes: complete((x.script as Script).scenes, channel) }, EVERY); } catch (e) { throw new UsageError(`The script can't be saved like this: ${(e as Error).message}`); }
  if (what === "line" ? !r.scenes.some((c) => c.id === scene) : scene && !r.scenes.some((c) => c.id === scene)) throw new UsageError("This scene isn't in the script any more.");
  const targets = r.scenes.filter((c) => (!scene || c.id === scene) && c.origin === "code" && !(channel.globe && c.globe?.panel !== "drawing"));
  if (what === "drawing") {
    if (!["done", "waiting"].includes(stateOf(id, "scenes"))) throw new UsageError("The scenes of this video haven't been drawn yet.");
    if (!targets.length) throw new UsageError("This scene isn't drawn by an AI.");
  }
  if (what === "review" && !["done", "waiting"].includes(stateOf(id, "score"))) throw new UsageError("The final video isn't ready yet.");
  const role = what === "drawing" ? "scenes" : what === "review" ? "review" : "script", key = crypto.randomBytes(4).toString("hex"), mine: VideoRequest = { ...p, providers: { ...p.providers, [role]: ai.provider }, ...(what === "review" && reason ? { notes: { ...p.notes, review: [p.notes?.review, reason].filter(Boolean).join("\n") } } : {}) };
  const t: Try = { key, state: "working", what, scene, ai: ai.provider, name: ai.name, reason, base: baseOf(saved), started: now() }, note = (y: Partial<Try>) => { if (working.get(id) === key) save(at(id, "try", "try.json"), { ...t, ...y }); };
  working.set(id, key); note({});
  return (async () => {
    try {
      if (what === "script") note({ state: "ready", script: await writeScript(id, mine, reason ? [reason] : [], JSON.stringify(r, null, 2), true) });
      else if (what === "line") note({ state: "ready", script: await writeLine(id, mine, r, scene!, reason) });
      else if (what === "review") note({ state: "ready", review: await review(id, mine) });
      else {
        const studio = await openStudio(id, mine);
        await inBatches(targets, 3, async (c) => { if (working.get(id) === key) await tryDrawing(id, mine, studio, c.id, reason, () => working.get(id) === key); });
        note({ state: "ready", pictures: targets.map((c) => c.id) });
      }
    } catch (e) { note({ state: "error", detail: (e as Error).message }); throw e; } finally { if (working.get(id) === key) working.delete(id); }
  })();
}

/** The person prefers the other review: it becomes the score of the video, and this AI does the next ones here. */
export function keepReview(id: string) {
  assertFree(id);
  const p = readRequest(id), t = getTry(id);
  if (t?.what !== "review" || !t.review || !["done", "waiting"].includes(stateOf(id, "score"))) throw new UsageError("The new review isn't here any more. Ask for it again.");
  saveReview(id, t.ai, t.review); run("UPDATE videos SET request=? WHERE id=?", JSON.stringify({ ...p, providers: { ...p.providers, review: t.ai } }), id); dropTry(id);
}

/** Draws one scene apart, checks it like in the video, and takes a picture of the two versions. */
async function tryDrawing(id: string, p: VideoRequest, studio: Awaited<ReturnType<typeof openStudio>>, scene: string, reason: string, wanted: () => boolean) {
  const i = studio.r.scenes.findIndex((c) => c.id === scene), language = p.languages[0], format = formatsOf(p)[0];
  const now = fs.readFileSync(at(id, "scenes", `${scene}.html`), "utf8"), wish = `\n\nThe person wants another version of this scene. Draw it again in your own way, with another composition.${reason ? ` What they didn't like: ${reason}` : ""}`;
  const project = (name: string, html: string) => soloProject(id, p, studio, i, name, html), picture = (inner: string, name: string) => soloPicture(inner, p, tried(id, `${scene}-${name}`, "jpg"));
  fs.mkdirSync(at(id, "try"), { recursive: true });
  try {
    const [first] = await Promise.all([drawScene(id, p, studio, i, reason ? now : "", wish), project("old", now).then((x) => picture(x, "old"))]);
    if (!wanted()) return;
    const serious = async (inner: string) => (await check(projectFolder(inner, language, format), format, [scene])).filter((f) => f.serious);
    let best = first, made = await project("new", first); const found = await serious(made);
    if (found.length) {
      const second = await drawScene(id, p, studio, i, first, problemsFound(found)), fixed = await project("fixed", second);
      if ((await serious(fixed)).length <= found.length) { best = second; made = fixed; }
    }
    await picture(made, "new");
    if (wanted()) { save(tried(id, scene), best); save(tried(id, scene, "json"), { ai: p.providers.scenes, reason }); }
  } finally { for (const x of ["old", "new", "fixed"]) dropSolo(id, scene, x); }
}
