// The factory's actions. The terminal and the API only call these functions.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Busy, PlanLimit, UsageError, type VideoRequest } from "./types.ts";
import { standIn } from "./ais.ts";
import { now, stock, run, all, one } from "./database.ts";
import { freeSlot, rhythmOf, setSlot, slotOf } from "./calendar.ts";
import { getChannel } from "./registry.ts";
import { readJson, videoFolder } from "./config.ts";
import { findStep, estimateMedia, keepDrawings, steps, writeFiles } from "./steps.ts";
import { allowance, spent } from "./ai.ts";
import { planNow, planUsedBy, progressOf, recordRun, scriptFacts, setPart, workedOn } from "./progress.ts";
import { assertUnscheduled, hasToPost, listPosts, preparePost, preparePosts, publishAutomatically, setDate, settlePosts, type PublishOptions } from "./publish.ts";
import { prepareRequest } from "./request.ts";
import { alsoFits } from "../platforms/index.ts";
import { providers, separate } from "../providers/index.ts";
import { canSkipPerson } from "../learning/score.ts";

type State = "pending" | "running" | "waiting" | "done" | "error";
interface StepRow { step: string; state: State; detail: string | null; changed: string | null }

export function create(input: unknown): string {
  const p = prepareRequest(input);
  const name = p.topic.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");
  const id = `${p.channel}-${name || "video"}-${crypto.randomBytes(3).toString("hex")}`;
  run("INSERT INTO videos (id, request, created) VALUES (?,?,?)", id, JSON.stringify(p), now());
  for (const e of steps) mark(id, e.name, "pending");
  fs.mkdirSync(videoFolder(id), { recursive: true });
  return id;
}
const mark = (id: string, step: string, state: State, detail: string | null = null) => run("INSERT INTO steps VALUES (?,?,?,?,?) ON CONFLICT DO UPDATE SET state=excluded.state, detail=excluded.detail, changed=excluded.changed", id, step, state, detail, now());
export function readRequest(id: string): VideoRequest {
  const v = one<{ request: string }>("SELECT request FROM videos WHERE id=?", id);
  if (!v) throw new UsageError(`Video "${id}" doesn't exist. See yours with: node factory.ts list`);
  return JSON.parse(v.request) as VideoRequest;
}
export const stateOf = (id: string, step: string) => status(id).find((e) => e.step === step)!.state;
const inOrder = (l: StepRow[]) => steps.map((e) => l.find((x) => x.step === e.name) ?? { step: e.name, state: "pending" as State, detail: null, changed: null });
const status = (id: string) => inOrder(all<StepRow>("SELECT step, state, detail, changed FROM steps WHERE video=?", id));

export async function getVideo(id: string) {
  const request = readRequest(id), list = status(id), current = list.find((e) => e.state !== "done");
  let forecast: Awaited<ReturnType<typeof estimateMedia>> | null = null;
  if (list[0].state !== "pending" && list.find((e) => e.step === "scenes")!.state !== "done") try { forecast = await estimateMedia(id, request); } catch { /* no script yet, or no internet */ }
  return { id, request, discarded: isDiscarded(id), slot: slotOf(id), folder: videoFolder(id), steps: list, status: !current ? "ready" : current.state, step: current?.step ?? null, active: inProgress(id), channel: getChannel(request.channel, true).name, spent_usd: spent(id), allowed_usd: allowance(request), costs: all<{ provider: string; usd: number }>("SELECT provider, SUM(usd) usd FROM spending WHERE video=? GROUP BY provider ORDER BY usd DESC", id), work: progressOf(id, request, list, inProgress(id)), took: workedOn(id), plan: planNow(), planUsed: planUsedBy(id), forecast, fits: current ? [] : alsoFits(request.platforms), posts: listPosts(id, request, inProgress(id)), scores: all("SELECT author, score, criteria, comment, timestamp FROM scores WHERE video=? ORDER BY id", id) };
}
/** Starting price of AI video scenes, with 8 s clips. Null when the model doesn't say. */
export async function estimateVideo(name: string, duration: number, formats: number) {
  const { provider, model } = separate(name), target = providers.video[provider];
  if (!target || !model || !(duration > 0 && duration <= 1200) || ![1, 2].includes(formats)) throw new UsageError("Enter the model, the duration and the formats.");
  const clip = await target.estimate({ model, format: "16:9", seconds: 8 });
  return clip === null ? null : clip * Math.ceil(duration / 8) * formats;
}
/** The name the script gave the video, once there is one. */
/** Every video, asked of the database at once: with hundreds of them, one question each made the screens slow. */
export function listVideos(discarded = false) {
  const away = discarded ? 1 : 0, names = new Map<string, string>(), done = new Map<string, StepRow[]>();
  for (const { video, ...s } of all<StepRow & { video: string }>("SELECT video, step, state, detail, changed FROM steps WHERE video IN (SELECT id FROM videos WHERE archived=?)", away)) { const l = done.get(video); if (l) l.push(s); else done.set(video, [s]); }
  const nameOf = (id: string) => { if (!names.has(id)) names.set(id, getChannel(id, true).name); return names.get(id)!; };
  return all<{ id: string; created: string; request: string; series: string | null; slot: string | null }>("SELECT id, created, request, series, slot FROM videos WHERE archived=? ORDER BY created DESC", away).map(({ request, ...v }) => { const p = JSON.parse(request) as VideoRequest, l = inOrder(done.get(v.id) ?? []), facts = scriptFacts(v.id, p.languages[0]), active = inProgress(v.id), a = l.find((e) => e.state !== "done"); return { ...v, topic: p.topic, title: facts?.title ?? null, channel: nameOf(p.channel), channelId: p.channel, style: p.style, duration: p.duration, language: p.languages[0], active, step: a?.step ?? null, status: a?.state ?? "ready", detail: a?.detail ?? null, work: a ? progressOf(v.id, p, l, active, Date.now(), facts?.scenes) : null }; });
}

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } };
const inUse = new Set<string>();
function claim(id: string) {
  const db = stock();
  db.exec("BEGIN IMMEDIATE");
  try {
    const owner = one<{ pid: number | null }>("SELECT pid FROM videos WHERE id=?", id)?.pid;
    if (inUse.has(id) || (owner && owner !== process.pid && alive(owner))) throw new UsageError("This video is already being made in another window.");
    run("UPDATE videos SET pid=? WHERE id=?", process.pid, id); inUse.add(id);
    db.exec("COMMIT");
  } catch (e) { db.exec("ROLLBACK"); throw e; }
}
const release = (id: string) => { inUse.delete(id); run("UPDATE videos SET pid=NULL WHERE id=?", id); };
const inProgress = (id: string) => { const d = one<{ pid: number | null }>("SELECT pid FROM videos WHERE id=?", id)?.pid; return inUse.has(id) || Boolean(d && d !== process.pid && alive(d)); };
const isDiscarded = (id: string) => Boolean(one<{ archived: number }>("SELECT archived FROM videos WHERE id=?", id)?.archived);
export function assertFree(id: string) {
  if (inProgress(id)) throw new UsageError("Wait for the current step to finish.");
  if (isDiscarded(id)) throw new UsageError("This video was discarded. Bring it back first.");
}
/** Takes a video out of the way, or brings it back. Its files and everything already made stay. */
export function discard(id: string, on: boolean) {
  readRequest(id);
  if (!on) return void run("UPDATE videos SET archived=0 WHERE id=?", id);
  assertFree(id); assertUnscheduled(id);
  run("UPDATE videos SET archived=1, queued=0, place=NULL, wait=NULL, slot=NULL WHERE id=?", id);
}

/** What can be made for many videos ahead of time. The rest draws and renders. */
export const PREPARE = ["script", "translation", "voice"];
/** Moves forward until it finishes, needs a person or fails. It can be called again at any time. "only" has the steps it can do: it stops before any other. */
export async function advance(id: string, notify: (m: string) => void = () => {}, only?: string[]): Promise<void> {
  readRequest(id); claim(id);
  let finished = false;
  try {
    for (const e of steps) {
      const s = status(id).find((x) => x.step === e.name)!.state;
      if (s === "done") continue;
      if (s === "waiting" || (only && !only.includes(e.name))) return;
      const p = readRequest(id);
      mark(id, e.name, "running"); setPart(id); notify(`${e.does}...`);
      const start = Date.now(), took = (finished: boolean) => recordRun(id, p, e.name, (Date.now() - start) / 1000, finished);
      try {
        const detail = await e.advance(id, p, notify, (part) => setPart(id, part));
        took(true);
        const wait = e.gate && (p.approve.includes(e.gate) || (e.gate === "publishing" && !canSkipPerson(id, p)));
        mark(id, e.name, wait ? "waiting" : "done", detail);
        notify(`${e.name}: ${detail}`);
        if (wait) return;
        finished = e === steps.at(-1);
      } catch (error) { const later = error instanceof PlanLimit || (error instanceof Busy && Boolean(p.wait)); took(false); mark(id, e.name, later ? "pending" : "error", later ? null : (error as Error).message); throw error; }
    }
    if (!finished) return;
    const p = readRequest(id);
    // A date that went by while it was being corrected would send it out at once.
    if (rhythmOf(p.channel).on && hasToPost(id, p) && !(Date.parse(slotOf(id) ?? "") > Date.now())) setSlot(id, freeSlot(p.channel));
    await publishAutomatically(id, p, notify);
  } finally { setPart(id); release(id); }
}
/** Publishes one version of a finished video. What is wrong shows up right away; the upload goes on in the promise. */
export function publish(id: string, platform: string, language: string, o: PublishOptions, notify: (m: string) => void = () => {}): Promise<void> {
  const p = readRequest(id); assertFree(id);
  if (status(id).some((e) => e.state !== "done")) throw new UsageError("Finish and approve the video before publishing it.");
  claim(id);
  try { return preparePost(id, p, platform, language, o)(notify).finally(() => release(id)); } catch (e) { release(id); throw e; }
}
/** Publishes a finished video on several platforms, one after the other. What is wrong shows up right away. */
export function publishAll(id: string, targets: unknown, visibility: unknown, notify: (m: string) => void = () => {}): Promise<void> {
  const p = readRequest(id); assertFree(id);
  if (status(id).some((e) => e.state !== "done")) throw new UsageError("Finish and approve the video before publishing it.");
  claim(id);
  try { return preparePosts(id, p, targets, visibility)(notify).finally(() => release(id)); } catch (e) { release(id); throw e; }
}
/** Puts a finished video on the calendar, on the next free day or on a chosen one. Null takes it off. */
export async function schedule(id: string, at: unknown, notify: (m: string) => void = () => {}): Promise<{ sending: Promise<void> }> {
  const p = readRequest(id); assertFree(id);
  if (status(id).some((e) => e.state !== "done")) throw new UsageError("Finish and approve the video before publishing it.");
  const date = at === undefined ? freeSlot(p.channel) : at === null ? null : typeof at === "string" && Number.isFinite(Date.parse(at)) ? new Date(at).toISOString() : undefined;
  if (date === undefined || (date && !(Date.parse(date) > Date.now() && Date.parse(date) < Date.now() + 2 * 365 * 86_400_000))) throw new UsageError("Choose a date and time from now on.");
  claim(id);
  try { await setDate(id, p, date); } catch (e) { release(id); throw e; }
  // What wasn't sent yet goes now and waits there for its date.
  return { sending: (date && rhythmOf(p.channel).on ? publishAutomatically(id, p, notify) : Promise.resolve()).finally(() => release(id)) };
}
/** Sends what is still missing of a video that has a date, such as when a service gets room for it. */
export async function sendDated(id: string, notify: (m: string) => void = () => {}) {
  const p = readRequest(id); assertFree(id); claim(id);
  try { await publishAutomatically(id, p, notify); } finally { release(id); }
}
/** Two videos with a date change places. If the second one can't move, the first goes back. */
export async function swapDates(a: string, b: string, notify: (id: string, m: string) => void = () => {}) {
  const from = slotOf(a), to = slotOf(b);
  if (!from || !to) throw new UsageError("Only videos of the same kind change places: both with a date, or both still to be made.");
  const first = await schedule(a, to, (m) => notify(a, m)); await first.sending;
  try { await (await schedule(b, from, (m) => notify(b, m))).sending; } catch (e) { await (await schedule(a, from)).sending; throw e; }
}
/** Prepares a finished video for one more platform that takes the same file. It never publishes. */
export function addPlatform(id: string, platform: string) {
  const p = readRequest(id); assertFree(id);
  if (status(id).some((e) => e.state !== "done")) throw new UsageError("Finish and approve the video before publishing it.");
  if (!alsoFits(p.platforms).includes(platform)) throw new UsageError("This video doesn't fit that platform. Make a new one for it.");
  writeFiles(id, p, [platform]);
  run("UPDATE videos SET request=? WHERE id=?", JSON.stringify({ ...p, platforms: [...p.platforms, platform] }), id);
}
/** Whoever approves on the screen says which step they saw; if it changed in the meantime, nothing is approved. */
export function approve(id: string, seen = "") {
  readRequest(id); assertFree(id);
  const e = status(id).find((x) => x.state !== "done");
  if (e?.state !== "waiting") throw new UsageError("Nothing is waiting for approval in this video.");
  if (seen && seen !== e.step) throw new UsageError("This video moved to another step. Refresh the page and check again.");
  mark(id, e.step, "done", e.detail);
  return e.step;
}
/** The script came ready from outside: nobody has to write it, only to approve it. */
export const receiveScript = (id: string, detail: string, approved: boolean) => mark(id, "script", approved ? "done" : "waiting", detail);
/** Goes back to a step, with or without a correction. The correction is also used for learning. */
export function redo(id: string, step: string, text = "", scene: string | null = null) {
  readRequest(id); assertFree(id); findStep(step);
  if (text.length > 4000) throw new UsageError("The correction can have up to 4000 characters.");
  if (scene && step !== "scenes") throw new UsageError("The scene option only works for the scenes step.");
  assertUnscheduled(id);
  const i = steps.findIndex((e) => e.name === step), list = status(id);
  if (list[i].state === "pending") throw new UsageError(`The step ${step} hasn't been done yet.`);
  run("INSERT INTO corrections (video, step, scene, text, timestamp) VALUES (?,?,?,?,?)", id, step, scene, text.trim(), now());
  for (const e of steps.slice(i)) mark(id, e.name, "pending");
  settlePosts(id);
}
/** These steps will be done again: a list, or everything from one step on. What didn't change is kept. */
export function rewind(id: string, from: string | string[]) {
  assertFree(id);
  assertUnscheduled(id);
  const list = Array.isArray(from) ? from : steps.slice(steps.findIndex((e) => e.name === from)).map((e) => e.name);
  for (const e of list) if (stateOf(id, e) !== "pending") mark(id, e, "pending");
  settlePosts(id);
}
/** The step each AI does, by the name of the step. */
export const ROLE_OF: Record<string, "script" | "translation" | "scenes" | "review" | undefined> = { script: "script", translation: "translation", scenes: "scenes", score: "review" };
/** Gives the step that is waiting or stopped to another AI: the chosen one, or one that uses a plan. What is ready stays. False when there is nobody to do it. */
export function passOn(id: string, a: { provider: string } | null = standIn()): boolean {
  assertFree(id);
  const p = readRequest(id), role = ROLE_OF[status(id).find((e) => e.state !== "done")?.step ?? ""];
  if (!role || !a || p.providers[role] === a.provider) return false;
  if (role === "scenes") keepDrawings(id, p);
  run("UPDATE videos SET request=? WHERE id=?", JSON.stringify({ ...p, providers: { ...p.providers, [role]: a.provider } }), id);
  return true;
}
export function limit(id: string, usd: number) {
  const p = readRequest(id); assertFree(id);
  run("UPDATE videos SET request=? WHERE id=?", JSON.stringify(prepareRequest({ ...p, limit_usd: usd }, true)), id);
}
