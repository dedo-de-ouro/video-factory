// Gives the same ready example to several AIs, so the person can compare them before choosing. It creates no video and publishes nothing.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Finding } from "../composition/hyperframes.ts";
import { providers, separate } from "../providers/index.ts";
import { extractJson, instructions } from "./ai.ts";
import { aiById, listAis, type Ai as Registered } from "./ais.ts";
import { dataFolder, languages, readJson, ROOT, save } from "./config.ts";
import { now } from "./database.ts";
import { ROLES, type Role } from "./flow.ts";
import { recordPlan } from "./progress.ts";
import { checkScript, SCRIPT_FORMAT } from "./script.ts";
import { drawSample } from "./styles.ts";
import { UsageError, type Script, type Style } from "./types.ts";
import { inBatches } from "./voice.ts";

/** What the automatic check found. The screen turns it into words. */
export type Verdict = { ok: boolean; code: "drawing"; problems: string[] } | { ok: boolean; code: "length"; seconds: number } | { ok: boolean; code: "kept"; lost: string[] } | { ok: boolean; code: "found"; found: number; of: number; extra: number };
export interface Result { ai: string; provider: string; state: "working" | "ready" | "error"; started: string; seconds?: number; usd?: number; lines?: string[]; picture?: string; verdict?: Verdict; detail?: string }
interface Example {
  scenes: { line: string; visual: string; screen: Record<string, string> };
  script: { topic: string; duration: number; sources: Script["sources"] };
  translation: { names: string[] } & Record<string, { to: string; script: Script }>;
  review: { lines: string[]; mistakes: { frame: number; kind: string }[] };
}
const FOLDER = path.join(ROOT, "templates/tests"), example = () => readJson<Example>(path.join(FOLDER, "example.json"));
type Ai = Pick<Registered, "id" | "provider" | "limit_usd">;
const KINDS = { cut_text: "a text is cut or leaves the frame", wrong_number: "a number on the screen isn't the one in the line", wrong_picture: "the picture shows something else, not what the line says", hard_to_read: "a text has too little contrast", overlap: "a text or object covers another by mistake", empty: "the frame is empty" };
const at = (...x: string[]) => path.join(dataFolder(), "tests", ...x), fileOf = (job: Role) => at(`${job}.json`);
const isJob = (x: unknown): x is Role => ROLES.includes(x as Role);

const working = new Set<string>(), keyOf = (job: Role, ai: string) => `${job}/${ai}`;
const stored = (job: Role): Record<string, Result> => (fs.existsSync(fileOf(job)) ? readJson(fileOf(job)) : {});
const keep = (job: Role, r: Result) => save(fileOf(job), { ...stored(job), [r.ai]: r });
/** The last result of each AI still on the list, in the order of the list. */
export const benchView = () => Object.fromEntries(ROLES.map((job) => {
  const l = stored(job);
  return [job, listAis().flatMap((a) => { const r = l[a.id]; return !r || r.provider !== a.provider ? [] : [r.state === "working" && !working.has(keyOf(job, a.id)) ? { ...r, state: "error" as const, detail: "The factory closed before this was done. Ask for it again." } : r]; })];
})) as Record<Role, Result[]>;
export const benchPicture = (ai: string, version: string) => { const f = /^[a-z0-9]+$/.test(ai) && /^[a-f0-9]{8}$/.test(version) ? at(`${ai}-${version}.jpg`) : null; return f && fs.existsSync(f) ? f : null; };

/** One turn at a time in the browser, which already uses several processor cores. */
let turn: Promise<unknown> = Promise.resolve();
const alone = <T>(fn: () => Promise<T>): Promise<T> => { const mine = turn.then(fn, fn); turn = mine.catch(() => {}); return mine; };

/** Asks one AI, counting only the time and the money of its replies. A wrong reply can be fixed once, like in a video. */
function asker(ai: Ai) {
  const { provider, model } = separate(ai.provider), target = providers.text[provider], bill = { seconds: 0, usd: 0 };
  const one = async (skill: string, message: string, images?: string[]) => {
    if (ai.limit_usd && bill.usd >= ai.limit_usd) throw new UsageError("This AI reached the most it may spend, before finishing the test.");
    const start = performance.now();
    try { const r = await target.generate({ system: instructions(skill, ""), message, model, images }); bill.usd += r.usd; recordPlan(null, r.plan); return r.text; } finally { bill.seconds += (performance.now() - start) / 1000; }
  };
  return { bill, async ask<T>(skill: string, message: string, read: (text: string) => T, images?: string[]): Promise<T> {
    const first = await one(skill, message, images);
    try { return read(first); } catch (e) {
      const second = await one(skill, `${message}\n\n---\nYour previous reply was:\n${first.slice(0, 60_000)}\n\nIt was rejected:\n${(e as Error).message}\n\nReply again, complete and corrected.`, images);
      try { return read(second); } catch { throw new UsageError("It didn't reply in the format the factory needs, even after a second chance."); }
    }
  } };
}
type Done = Pick<Result, "lines" | "picture" | "verdict">;
type Ask = ReturnType<typeof asker>["ask"];

/** The names of the problems people understand. */
const problemOf = (f: Finding) => (/contrast/i.test(f.code + f.message) ? "contrast" : /overlap|occlu|cover/i.test(f.code + f.message) ? "overlap" : /clip|cut|overflow|outside|safe/i.test(f.code + f.message) ? "cut" : "other");
export const digits = (t: string) => (t.replace(/(\d)[.,\s](?=\d{3}\b)/g, "$1").match(/\d+/g) ?? []).sort().join();
export const speechSeconds = (r: Script) => Math.round(r.scenes.reduce((n, c) => n + c.line.split(/\s+/).length, 0) / 2.4);
/** Numbers and names that a translation lost, or a text that stayed as it was. */
export function lostIn(before: Script, after: Script, names: string[]): string[] {
  const all = (r: Script) => r.scenes.map((c) => `${c.line} ${Object.values(c.screen).join(" ")}`);
  const a = all(before), b = all(after);
  return [...(a.some((x, i) => digits(x) !== digits(b[i])) ? ["number"] : []), ...(names.some((n) => a.some((x, i) => x.includes(n) && !b[i].includes(n))) ? ["name"] : []), ...(before.scenes.some((c, i) => c.line === after.scenes[i].line) ? ["language"] : [])];
}
export function judge(found: { frame: number; kind: string }[], mistakes: { frame: number; kind: string }[]) {
  const hit = (l: { frame: number; kind: string }[], x: { frame: number; kind: string }) => l.some((y) => y.frame === x.frame && y.kind === x.kind), n = mistakes.filter((m) => hit(found, m)).length, extra = found.filter((x) => !hit(mistakes, x)).length;
  return { ok: n === mistakes.length && extra < 2, code: "found" as const, found: n, of: mistakes.length, extra };
}

const JOBS: Record<Role, (ask: Ask, ai: Ai, language: string) => Promise<Done>> = {
  async scenes(ask, ai) {
    const style = JSON.parse(fs.readFileSync(path.join(ROOT, "templates/styles/flat-shapes.json"), "utf8")) as Style, picture = crypto.randomBytes(4).toString("hex");
    const left = await drawSample({ project: path.join("..", "tests", `work-${ai.id}`), id: "flat-shapes", style: { ...style, colors: style.colors ?? [] }, sample: example().scenes, seconds: 5, output: at(`${ai.id}-${picture}.jpg`), ask: (m, read) => ask("scene", m, read), alone });
    return { picture, verdict: { ok: !left.length, code: "drawing", problems: [...new Set(left.map(problemOf))] } };
  },
  async script(ask, _ai, language) {
    const e = example().script;
    const r = await ask("script", `Channel: Curiosities. Tone: curious, light and direct. Visual style: clean flat shapes.\n\nTopic: ${e.topic}\nDuration: ${e.duration} seconds, about ${Math.round(e.duration * 2.4)} spoken words in total, in 2 or 3 scenes.\nWrite the script in this language: ${languages()[language].name}.\nAllowed scene origins: code.\n\nThe research is done and you can't search the web. Use only these facts and keep them as sources:\n${JSON.stringify(e.sources)}\n\nReply only with a JSON object in this format:\n${SCRIPT_FORMAT}`, (t) => checkScript(extractJson(t), ["code"]));
    const seconds = speechSeconds(r);
    return { lines: [r.title, ...r.scenes.map((c) => c.line)], verdict: { ok: Math.abs(seconds - e.duration) <= 3, code: "length", seconds } };
  },
  async translation(ask, _ai, language) {
    const e = example().translation, { to, script } = e[language];
    const r = await ask("translation", `Adapt from ${languages()[language].name} to ${languages()[to].name}. Reply only with the complete JSON object, in the same format.\n\n${JSON.stringify(script, null, 2)}`, (t) => checkScript(extractJson(t), ["code"], script)), lost = lostIn(script, r, e.names);
    return { lines: [r.title, ...r.scenes.map((c) => c.line)], verdict: { ok: !lost.length, code: "kept", lost } };
  },
  async review(ask, _ai, language) {
    const e = example().review;
    const l = await ask("review", `This time don't give scores. Look for mistakes. There is one frame for each line of the narration, in the same order:\n${e.lines.map((x, i) => `Frame ${i + 1}: "${x}"`).join("\n")}\n\nSome frames may be right. Report only mistakes you can see, each with its frame and one of these kinds:\n${Object.entries(KINDS).map(([k, x]) => `- ${k}: ${x}`).join("\n")}\n\nWrite "what" in ${languages()[language].name}, in one short sentence. Reply only with JSON: {"mistakes": [{"frame": 1, "kind": "", "what": ""}]}`, (t) => {
      const m = (extractJson(t) as { mistakes?: { frame: number; kind: string; what: string }[] }).mistakes;
      if (!Array.isArray(m) || m.some((x) => !Number.isInteger(x?.frame) || !Object.hasOwn(KINDS, x.kind) || typeof x.what !== "string")) throw new Error(`mistakes must be a list with frame, kind and what, and kind accepts ${Object.keys(KINDS).join(", ")}`);
      return m;
    }, e.lines.map((_, i) => path.join(FOLDER, `frame-${i + 1}.jpg`)));
    return { lines: l.slice(0, 12).map((x) => `${x.frame}. ${x.what.slice(0, 300)}`), verdict: judge(l, e.mistakes) };
  },
};

/** Starts the test and returns when all of them finish. One that fails doesn't hold the others. */
export function startBench(x: Record<string, unknown>): Promise<void> {
  const job = x.job, ids = x.ais, language = String(x.language ?? "en-US");
  if (!isJob(job)) throw new UsageError("Choose what to test: script, translation, scenes or review.");
  if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length) throw new UsageError("Choose at least one AI.");
  if (!Object.hasOwn(example().translation, language) || !languages()[language]) throw new UsageError("The test runs in pt-BR, en-US or es-MX.");
  const ais = ids.map((id) => aiById(String(id)) ?? (() => { throw new UsageError("This AI isn't on the list."); })());
  if (ais.some((a) => working.has(keyOf(job, a.id)))) throw new UsageError("This test is already running.");
  const started = now(), before = stored(job);
  for (const a of ais) { working.add(keyOf(job, a.id)); keep(job, { ai: a.id, provider: a.provider, state: "working", started }); }
  return inBatches(ais, 3, async (a) => {
    const { bill, ask } = asker(a), base = { ai: a.id, provider: a.provider, started }, count = () => ({ seconds: Math.max(1, Math.round(bill.seconds)), usd: bill.usd });
    try { const done = await JOBS[job](ask, a, language); keep(job, { ...base, state: "ready", ...done, ...count() }); }
    catch (e) { keep(job, { ...base, state: "error", detail: (e as Error).message, ...count() }); console.error(`Test of ${a.name}: ${(e as Error).message}`); }
    finally { working.delete(keyOf(job, a.id)); const old = before[a.id]?.picture; if (old) fs.rmSync(at(`${a.id}-${old}.jpg`), { force: true }); }
  }).then(() => {});
}
