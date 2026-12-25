// How far a video is, how long it still takes and how much of the AI plans it used. Times come from the videos already made on this computer.
import fs from "node:fs";
import path from "node:path";
import type { PlanUsage } from "../providers/types.ts";
import { dataFolder, readJson, videoFolder } from "./config.ts";
import { all, now, one, run } from "./database.ts";
import { formatsOf } from "./request.ts";
import type { Gate, Script, VideoRequest } from "./types.ts";

/** "made" leaves out what was kept from before. */
export interface Part { done: number; made: number; total: number }
interface StepState { step: string; state: string; changed: string | null }
/** Seconds per unit until there is history: per script, language, second of video or scene. Measured in a real one-minute video. */
const FIRST_GUESS: Record<string, number> = { script: 150, translation: 60, voice: 0.25, scenes: 190, preview: 1.4, generate: 1.6, score: 30, files: 2 };
const SECONDS_PER_SCENE = 9, ENOUGH = 10, UNSEEN = 3;
/** Scenes drawn at the same time. The plans take more; the free AIs get crowded. */
export const atOnce = (p: VideoRequest) => (p.providers.scenes.startsWith("openrouter/") ? 3 : 6);

const parts = new Map<string, Part>();
export const setPart = (id: string, part?: Part) => { if (part) parts.set(id, part); else parts.delete(id); };

const scripts = new Map<string, { version: string; title: string; scenes: number }>();
/** The title and the number of scenes of a script. It is read again only when the file changes. */
export function scriptFacts(id: string, language: string) {
  const file = path.join(videoFolder(id), `script.${language}.json`), at = fs.statSync(file, { throwIfNoEntry: false });
  if (!at) return null;
  const version = `${at.mtimeMs}/${at.size}`, known = scripts.get(file);
  if (known?.version === version) return known;
  try { const { title, scenes } = readJson<Script>(file), facts = { version, title, scenes: scenes.length }; scripts.set(file, facts); return facts; } catch { return null; /* being written */ }
}
function sceneCount(p: VideoRequest, id?: string) {
  const known = id && scriptFacts(id, p.languages[0]);
  if (known) return known.scenes;
  return Math.max(1, Math.round(p.duration / SECONDS_PER_SCENE));
}
/** What changes the pace of a step. Videos made another way don't enter the average. */
const kindOf = (step: string, p: VideoRequest) => ({ script: p.providers.script, translation: p.providers.translation, voice: p.providers.voice, scenes: `${p.scenes}/${p.providers[p.scenes === "image" || p.scenes === "video" ? p.scenes : "scenes"]}`, score: p.providers.review }[step] ?? "");
function unitsOf(p: VideoRequest, id?: string, scenes = sceneCount(p, id)): Record<string, number> {
  const f = formatsOf(p).length;
  return { script: 1, translation: p.languages.length - 1, voice: p.duration * p.languages.length, scenes, preview: p.duration * f, generate: p.duration * f * p.languages.length, score: 1, files: 1 };
}
let paces = { version: "", known: new Map<string, number | null>() };
/** The same for every video made the same way, so it is worked out again only after another step ends. */
function pace(step: string, kind: string, version: string) {
  if (paces.version !== version) paces = { version, known: new Map() };
  const key = `${step} ${kind}`, known = paces.known.get(key);
  if (known !== undefined) return known;
  const x = measured(step, kind); paces.known.set(key, x); return x;
}
function measured(step: string, kind: string) {
  const l = all<{ x: number }>("SELECT seconds / units x FROM runs WHERE step=? AND kind=? AND whole=1 ORDER BY rowid DESC LIMIT ?", step, kind, ENOUGH).map((r) => r.x).sort((a, b) => a - b);
  return l.length ? (l[(l.length - 1) >> 1] + l[l.length >> 1]) / 2 : null;
}
/** Keeps how long a step took. Only a whole step, not a redone scene, teaches the pace. */
export function recordRun(id: string, p: VideoRequest, step: string, seconds: number, finished: boolean) {
  const units = unitsOf(p, id)[step] ?? 0, part = parts.get(id), whole = finished && units > 0 && (step !== "scenes" || part?.made === units);
  run("INSERT INTO runs (video, step, kind, units, seconds, whole, timestamp) VALUES (?,?,?,?,?,?,?)", id, step, kindOf(step, p), units, seconds, whole ? 1 : 0, now());
}
/** Seconds each step should take. "learned" is false while the scenes, the longest step, only have the first guess. */
export function estimate(p: VideoRequest, id?: string, scenes?: number) {
  const units = unitsOf(p, id, scenes), version = `${dataFolder()} ${one<{ x: number | null }>("SELECT MAX(rowid) x FROM runs")?.x}`, learned = pace("scenes", kindOf("scenes", p), version) !== null;
  const seconds = Object.fromEntries(Object.keys(FIRST_GUESS).map((s) => [s, units[s] * (pace(s, kindOf(s, p), version) ?? FIRST_GUESS[s])]));
  return { seconds, total: Object.values(seconds).reduce((a, b) => a + b, 0), learned };
}

export interface Progress { percent: number; left: number; next: number; drawing: number; stops: boolean; learned: boolean; part: Part | null }
/** "left" is the work that remains; "next" goes only as far as the next stop for the person; "drawing" is how long it holds the line. */
export function progressOf(id: string, p: VideoRequest, steps: StepState[], active: boolean, clock = Date.now(), scenes?: number): Progress {
  const { seconds, total, learned } = estimate(p, id, scenes), part = active ? parts.get(id) ?? null : null, gates: Record<string, Gate> = { script: "script", preview: "preview", score: "publishing" };
  let worked = 0, left = 0, next = 0, drawing = 0, stops = false;
  for (const { step, state, changed } of steps) {
    const all = seconds[step] ?? 0;
    if (state === "done" || state === "waiting") { worked += all; continue; }
    let share = 0, rest = all;
    if (active && state === "running") {
      const elapsed = Math.max(0, (clock - Date.parse(changed ?? "")) / 1000 || 0), byTime = all ? elapsed / all : 0;
      // With countable parts, time only guesses inside some of what is being made now.
      share = part?.total ? Math.min(Math.max(byTime, part.done / part.total), Math.min(part.total, part.done + UNSEEN) / part.total) : byTime;
      share = Math.min(share, 0.95);
      rest = Math.max(all * (1 - share), elapsed > all ? elapsed / share * (1 - share) : 0);
    }
    worked += all * share; left += rest; if (step === "scenes") drawing = rest;
    if (!stops) { next += rest; stops = Boolean(gates[step] && p.approve.includes(gates[step])); }
  }
  const ready = steps.every((s) => s.state === "done");
  return { percent: ready ? 100 : Math.min(99, Math.floor(worked / total * 100)), left: Math.round(left), next: Math.round(next), drawing: Math.round(drawing), stops, learned, part };
}
/** Time each step really took, adding up the tries. */
export const workedOn = (id: string) => Object.fromEntries(all<{ step: string; t: number }>("SELECT step, SUM(seconds) t FROM runs WHERE video=? GROUP BY step", id).map((r) => [r.step, Math.round(r.t)]));

// ---------- AI plans ----------
interface Reading { video: string | null; five: number | null; five_reset: number | null; week: number | null; week_reset: number | null; timestamp: string }
export function recordPlan(video: string | null, plan?: PlanUsage) {
  if (plan) run("INSERT INTO plan_usage VALUES (?,?,?,?,?,?)", video, plan.five?.used ?? null, plan.five?.resets ?? null, plan.week?.used ?? null, plan.week?.resets ?? null, now());
}
/** Last known use of the Claude plan. A window that already renewed goes back to zero. */
export function planNow(clock = Date.now()) {
  const l = all<Reading>("SELECT * FROM plan_usage ORDER BY rowid DESC LIMIT 50"), [r] = l;
  if (!r) return null;
  // Requests made at the same time may answer with an older number, so the highest of the last minutes counts.
  const recent = l.filter((x) => Date.parse(r.timestamp) - Date.parse(x.timestamp) < 15 * 60_000);
  const read = (k: "five" | "week") => {
    const seen = recent.filter((x) => x[k] !== null && x[`${k}_reset`] !== null), resets = Math.max(...seen.map((x) => x[`${k}_reset`]!));
    if (!seen.length) return null;
    return resets * 1000 <= clock ? { used: 0, resets: null } : { used: Math.max(...seen.filter((x) => x[`${k}_reset`] === resets).map((x) => x[k]!)), resets };
  };
  return { five: read("five"), week: read("week"), at: r.timestamp };
}
/** How much the plan went up while this video was being made. Other use at the same time enters too, so it is only approximate. */
export function planUsedBy(video: string) {
  const l = all<Reading>("SELECT * FROM plan_usage WHERE video=? ORDER BY rowid", video);
  if (!l.length) return null;
  const rise = (k: "five" | "week") => {
    let sum = 0, top = 0, window: number | null = null, last = 0;
    for (const r of l) {
      const used = r[k], resets = r[`${k}_reset`], at = Date.parse(r.timestamp);
      if (used === null || resets === null) continue;
      if (resets !== window) { window = resets; top = used; }
      // Scenes are drawn at the same time and may answer with an older number, so only what goes over the highest counts.
      // A long pause is the person thinking, not the video working.
      else if (used > top) { if (at - last <= 20 * 60_000) sum += used - top; top = used; }
      last = at;
    }
    return sum;
  };
  return { five: rise("five"), week: rise("week") };
}
