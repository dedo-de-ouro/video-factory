// The person's own request, answered by several AIs, free or paid, to compare: scripts in one test, and scenes, pictures and short videos in the other. It creates no video of a channel and publishes nothing.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { mediaModels, freeModels, rankFree } from "../providers/openrouter.ts";
import { providers, separate } from "../providers/index.ts";
import type { Job } from "../providers/types.ts";
import { extractJson } from "./ai.ts";
import { listAis } from "./ais.ts";
import { asker, problemOf, speechSeconds } from "./bench.ts";
import { dataFolder, languages, readJson, ROOT, save } from "./config.ts";
import { now } from "./database.ts";
import { checkScript, SCRIPT_FORMAT } from "./script.ts";
import { drawSample } from "./styles.ts";
import { recordTry, triedModels } from "./tried.ts";
import { UsageError, type Format, type Script, type Style } from "./types.ts";
import { inBatches } from "./voice.ts";

export type Kind = "text" | "media";
export type Type = "text" | "scene" | "image" | "video";
/** Something that can take the test. "usd" is about how much it costs, and 0 when nothing is charged. */
export interface Entry { type: Type; provider: string; name: string; group: "free" | "plan" | "paid"; usd: number; top?: true; formats?: Format[]; problem?: string }
export interface LabResult { type: Type; provider: string; name: string; group: Entry["group"]; usd_expected: number; file: string; state: "working" | "ready" | "error"; seconds?: number; usd?: number; script?: Script; spoken?: number; problems?: string[]; detail?: string }
export interface Lab { request: string; duration: number; format: Format; search: boolean; language: string; started: string; results: LabResult[] }
export const DURATIONS = [15, 30, 60], SCENE_SECONDS = 5, MOST = 12;
/** What OpenRouter charges for the web search of one request, about. */
export const SEARCH_USD = 0.02;

const KINDS: Record<Kind, Type[]> = { text: ["text"], media: ["scene", "image", "video"] };
const at = (...x: string[]) => path.join(dataFolder(), "tests", "lab", ...x), fileOf = (kind: Kind) => at(`${kind}.json`);
const read = (kind: Kind): Lab | null => (fs.existsSync(fileOf(kind)) ? readJson<Lab>(fileOf(kind)) : null);
const keyOf = (kind: Kind, x: { type: Type; provider: string }) => `${kind}/${x.type}/${x.provider}`;
const working = new Set<string>();
const view = (kind: Kind) => {
  const l = read(kind); if (!l) return null;
  return { ...l, results: l.results.map((r) => (r.state === "working" && !working.has(keyOf(kind, r)) ? { ...r, state: "error" as const, detail: "The factory closed before this was done. Ask for it again." } : r)) };
};
export const labView = () => ({ text: view("text"), media: view("media") });
/** The tests running now, and how many answers have arrived. */
export const labNow = () => (Object.keys(KINDS) as Kind[]).flatMap((kind) => { const l = view(kind)?.results ?? [], left = l.filter((r) => r.state === "working").length; return left ? [{ what: kind, done: l.length - left, total: l.length }] : []; });
const EXTENSION: Record<Type, string> = { text: "json", scene: "mp4", image: "png", video: "mp4" };
/** The picture or video a test left. */
export const labFile = (name: string) => (/^[a-f0-9]{12}\.(mp4|png|jpg)$/.test(name) && fs.existsSync(at(name)) ? at(name) : null);

/** The well-known families come first in the long lists. The newest of each is the one shown. */
const TEXT_TOPS = [/^deepseek\/.*flash/, /^anthropic\/claude-haiku/, /^google\/gemini-.*flash/, /^openai\/gpt-/, /^anthropic\/claude-sonnet/], IMAGE_TOPS = [/flux/, /seedream/, /nano-banana/, /gpt-image/], VIDEO_TOPS = [/grok/, /veo.*lite/, /wan/, /flux/];
function mark<T extends { id: string }>(l: T[], tops: RegExp[]) { const ids = new Set(tops.map((t) => l.find((m) => t.test(m.id))?.id)); return l.map((m) => ({ ...m, top: ids.has(m.id) })); }
const clean = (name: string) => name.replace(/^[^:]+:\s+/, "");
/** Everything that can take each test, with about how much it costs. */
export async function labCatalog(): Promise<Record<Kind, Entry[]>> {
  const [{ models, paid }, media] = await Promise.all([freeModels(), mediaModels(SCENE_SECONDS)]), registered = listAis();
  const plan = registered.filter((a) => separate(a.provider).provider !== "openrouter").flatMap((a) => [{ provider: a.provider, name: a.name, problem: a.problem }, ...a.models.map((m) => ({ provider: `${a.provider}/${m.id}`, name: `${a.name} ${m.name}`, problem: a.problem }))]).map((a) => ({ ...a, group: "plan" as const, usd: 0, problem: a.problem ?? undefined }));
  // ":batch" and the like answer hours later or are only another way to the same model.
  const charged = mark(paid.filter((m) => !m.id.includes(":")).sort((a, b) => b.created - a.created), TEXT_TOPS);
  const texts = (type: "text" | "scene", job: Job, tokens: { reads: number; writes: number }): Entry[] => [
    ...rankFree(models, job, triedModels()).map((m) => ({ type, provider: `openrouter/${m.id}`, name: clean(m.name), group: "free" as const, usd: 0 })), ...plan.map((a) => ({ type, ...a })),
    ...charged.map((m) => ({ type, provider: `openrouter/${m.id}`, name: clean(m.name), group: "paid" as const, usd: (m.reads * tokens.reads + m.writes * tokens.writes) / 1e6, ...(m.top ? { top: true as const } : {}) })).sort((a, b) => a.usd - b.usd),
  ];
  const made = (type: "image" | "video", tops: RegExp[]): Entry[] => mark(media[type], tops).map((m) => ({ type, provider: `openrouter/${m.id}`, name: clean(m.name), group: "paid", usd: m.usd, formats: m.formats, ...(m.top ? { top: true as const } : {}) }));
  return { text: texts("text", "script", { reads: 3000, writes: 4000 }), media: [...texts("scene", "scenes", { reads: 12_000, writes: 15_000 }), ...made("image", IMAGE_TOPS), ...made("video", VIDEO_TOPS)] };
}
/** The free model that would do each job now. */
export async function bestNow() {
  const { models } = await freeModels();
  return Object.fromEntries((["script", "translation", "scenes", "review"] as Job[]).map((job) => { const l = rankFree(models, job, triedModels()); return [job, l.map((m) => ({ id: m.id, name: clean(m.name), drawing: m.drawing, intelligence: m.intelligence, sees: m.sees }))]; }));
}

/** One turn at a time in the browser, which already uses several processor cores. */
let turn: Promise<unknown> = Promise.resolve();
const alone = <T>(fn: () => Promise<T>): Promise<T> => { const mine = turn.then(fn, fn); turn = mine.catch(() => {}); return mine; };
type Done = Partial<LabResult>;
async function writeText(l: Lab, r: LabResult, a: ReturnType<typeof asker>): Promise<Done> {
  const script = await a.ask("script", `Channel: any. Tone and audience: the ones the request asks for. Visual style: clean flat shapes.\n\nWhat the person asked for, in their own words:\n${l.request}\n\nDuration: ${l.duration} seconds, about ${Math.round(l.duration * 2.4)} spoken words in total.\nWrite the script in this language: ${languages()[l.language].name}.\nAllowed scene origins: code.\n${l.search ? "Search the web to check the facts." : "There is no web search this time. Use only facts you are sure of. sources may be an empty list; never invent an address."}\n\nReply only with a JSON object in this format:\n${SCRIPT_FORMAT}`,
    (t) => checkScript(extractJson(t), ["code"]), undefined, { search: l.search, job: "script" });
  const spoken = speechSeconds(script);
  if (r.group === "free") recordTry(separate(r.provider).model!, Math.abs(spoken - l.duration) <= l.duration * .35);
  return { script, spoken };
}
async function drawScene(l: Lab, r: LabResult, a: ReturnType<typeof asker>): Promise<Done> {
  const style = JSON.parse(fs.readFileSync(path.join(ROOT, "templates/styles/flat-shapes.json"), "utf8")) as Style;
  const left = await drawSample({ project: path.join("..", "tests", `work-${r.file.slice(0, 12)}`), id: "flat-shapes", style: { ...style, colors: style.colors ?? [] }, sample: { line: "", visual: l.request, screen: {} }, seconds: SCENE_SECONDS, format: l.format, output: at(r.file.replace(".mp4", ".jpg")), video: at(r.file), ask: (m, readIt) => a.ask("scene", m, readIt, undefined, { job: "scenes" }), alone });
  return { problems: [...new Set(left.map(problemOf))] };
}
async function makeMedia(l: Lab, r: LabResult & { type: "image" | "video" }): Promise<number> {
  const { provider, model } = separate(r.provider); fs.mkdirSync(at(), { recursive: true });
  return (await providers[r.type][provider].generate({ description: l.request, format: l.format, model: model!, seconds: SCENE_SECONDS, output: at(r.file) })).usd;
}
const drop = (r: LabResult) => { for (const f of [r.file, r.file.replace(".mp4", ".jpg"), `${r.file}.job.json`]) fs.rmSync(at(f), { force: true, maxRetries: 5, retryDelay: 200 }); };

/** Starts the test and returns when all of them finish. "expected" is the total the person saw: a higher price stops here, before anything is charged. */
export async function startLab(x: Record<string, unknown>): Promise<{ done: Promise<void> }> {
  const kind = x.kind as Kind, request = String(x.request ?? "").trim(), duration = Number(x.duration ?? 15), format = String(x.format ?? "16:9") as Format, search = x.search === true, language = String(x.language ?? "en-US");
  if (!Object.hasOwn(KINDS, String(kind))) throw new UsageError("Choose what to test: text or media.");
  if (request.length < 3 || request.length > 2000) throw new UsageError("Write what you want, with 3 to 2000 characters.");
  if (!DURATIONS.includes(duration) || !["16:9", "9:16"].includes(format) || !Object.hasOwn(languages(), language)) throw new UsageError("Choose the length, the format and the language from the list.");
  if (!Array.isArray(x.items) || !x.items.length) throw new UsageError("Choose at least one AI.");
  if (x.items.length > MOST) throw new UsageError(`Choose up to ${MOST} AIs at a time.`);
  const all = (await labCatalog())[kind], chosen = (x.items as { type?: unknown; provider?: unknown }[]).map((i) => all.find((e) => e.type === i?.type && e.provider === i?.provider) ?? (() => { throw new UsageError("One of these AIs isn't available any more. Open the page again and choose another."); })());
  if (new Set(chosen.map((e) => keyOf(kind, e))).size !== chosen.length) throw new UsageError("Each AI can only be chosen once.");
  const off = chosen.find((e) => e.problem || (e.formats && !e.formats.includes(format)));
  if (off) throw new UsageError(off.problem ?? `${off.name} doesn't make videos in this format.`);
  const cost = (e: Entry) => e.usd + (search && kind === "text" && e.group !== "plan" ? SEARCH_USD : 0), total = chosen.reduce((n, e) => n + cost(e), 0);
  if (total > Number(x.expected ?? 0) + .005) throw new UsageError("The price changed since you opened the page. Check the new total and start again.");
  const old = read(kind), busy = old?.results.some((r) => working.has(keyOf(kind, r))), same = old && old.request === request && old.duration === duration && old.format === format && old.search === search && old.language === language;
  if (busy && (!same || chosen.some((e) => working.has(keyOf(kind, e))))) throw new UsageError("Wait for the current test to finish.");
  const lab: Lab = { request, duration, format, search, language, started: now(), results: same ? old.results : [] };
  if (old && !same) old.results.forEach(drop);
  const mine = chosen.map((e): LabResult => {
    const last = lab.results.find((r) => r.type === e.type && r.provider === e.provider), file = `${crypto.randomBytes(6).toString("hex")}.${EXTENSION[e.type]}`;
    // A video already paid for and still being made is picked up where it stopped, instead of being paid again.
    const waiting = last && fs.existsSync(at(`${last.file}.job.json`)); if (last && !waiting) drop(last);
    return { type: e.type, provider: e.provider, name: e.name, group: e.group, usd_expected: cost(e), file: waiting ? last.file : file, state: "working" };
  });
  lab.results = [...lab.results.filter((r) => !mine.some((m) => m.type === r.type && m.provider === r.provider)), ...mine];
  mine.forEach((r) => working.add(keyOf(kind, r))); save(fileOf(kind), lab);
  const keep = (r: LabResult) => { const l = read(kind)!; save(fileOf(kind), { ...l, results: l.results.map((y) => (y.type === r.type && y.provider === r.provider ? r : y)) }); };
  const done = inBatches(mine, 3, async (r) => {
    // A long answer may cost more than expected, but it doesn't get another try after passing this.
    const a = asker({ id: r.file, provider: r.provider, limit_usd: r.usd_expected ? Math.max(.05, r.usd_expected * 3) : 0 }), start = performance.now();
    let usd = 0; const count = () => ({ seconds: Math.max(1, Math.round(r.type === "image" || r.type === "video" ? (performance.now() - start) / 1000 : a.bill.seconds)), usd: usd + a.bill.usd });
    try {
      const more = r.type === "text" ? await writeText(lab, r, a) : r.type === "scene" ? await drawScene(lab, r, a) : (usd = await makeMedia(lab, r as LabResult & { type: "image" | "video" }), {});
      keep({ ...r, state: "ready", ...more, ...count() });
    } catch (e) {
      if (r.type === "text" && r.group === "free" && /didn't reply in the format/.test((e as Error).message)) recordTry(separate(r.provider).model!, false);
      // What the renderer says about a scene with a mistake in it means nothing to the person. The full text stays in the log.
      const broken = r.type === "scene" && /^node(\.exe)? failed \(/.test((e as Error).message);
      keep({ ...r, state: "error", detail: broken ? "The scene this AI made doesn't work. Try again or choose another AI." : (e as Error).message, ...count() }); console.error(`Test of ${r.name}: ${(e as Error).message}`);
    } finally { working.delete(keyOf(kind, r)); }
  }).then(() => {});
  return { done };
}
