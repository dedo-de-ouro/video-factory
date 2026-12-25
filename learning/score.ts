import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { now, run, all, one } from "../core/database.ts";
import { readJson, videoFolder } from "../core/config.ts";
import { finalFile, readScript } from "../core/steps.ts";
import { extractJson, askChecked } from "../core/ai.ts";
import { noteFor } from "../core/flow.ts";
import { formatsOf } from "../core/request.ts";
import { execute, ffmpeg } from "../core/process.ts";
import { UsageError, type VideoRequest, type Timings } from "../core/types.ts";

export const WEIGHTS = { hook: 25, clarity: 25, visual: 20, pacing: 15, originality: 15 };
export const REAL_WEIGHTS = { retention: 45, clicks: 25, engagement: 15, followers: 15 };
const MIN_HISTORY = 5;

/** Weighted average. What is missing doesn't become zero: its weight moves to what exists. */
export function weightedAverage(values: Record<string, number | null | undefined>, weights: Record<string, number>): number | null {
  let sum = 0, weight = 0;
  for (const [k, w] of Object.entries(weights)) { const v = values[k]; if (typeof v === "number") { sum += v * w; weight += w; } }
  return weight ? Math.round(sum / weight * 10) / 10 : null;
}

/** Technical gate: pass or fail. */
export async function technicalGate(id: string, p: VideoRequest): Promise<string[]> {
  const failures: string[] = [];
  for (const i of p.languages) for (const f of formatsOf(p)) {
    const file = finalFile(id, i, f), name = `${i} ${f}`, expected = readJson<Timings>(path.join(videoFolder(id), "voice", i, "timings.json")).duration;
    const j = JSON.parse((await execute(ffmpeg("ffprobe"), ["-v", "error", "-show_entries", "stream=codec_type,width,height:format=duration", "-of", "json", file])).output) as { streams: { codec_type: string; width?: number; height?: number }[]; format: { duration: string } };
    const v = j.streams.find((s) => s.codec_type === "video"), [W, H] = f === "9:16" ? [1080, 1920] : [1920, 1080];
    if (v?.width !== W || v.height !== H) failures.push(`${name}: size ${v?.width}x${v?.height}`);
    if (!j.streams.some((s) => s.codec_type === "audio")) failures.push(`${name}: no audio`);
    if (Math.abs(Number(j.format.duration) - expected) > 0.3) failures.push(`${name}: lasts ${j.format.duration} s instead of ${expected.toFixed(1)} s`);
    const sound = (await execute(ffmpeg("ffmpeg"), ["-hide_banner", "-nostats", "-i", file, "-af", "ebur128", "-f", "null", "-"])).error, lufs = Number([...sound.matchAll(/I:\s+(-?[\d.]+) LUFS/g)].at(-1)?.[1]);
    if (!(lufs > -18 && lufs < -11)) failures.push(`${name}: volume at ${lufs} LUFS, out of range`);
  }
  return failures;
}

export interface Review { score: number; criteria: Record<string, number>; comment: string }
/** Shows moments of the final video to the AI of the review. Nothing is saved here. */
export async function review(id: string, p: VideoRequest): Promise<Review> {
  const i = p.languages[0], f = formatsOf(p)[0], r = readScript(id, i), t = readJson<Timings>(path.join(videoFolder(id), "voice", i, "timings.json"));
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "factory-frames-"));
  try {
    // More frames in the hook, then one per scene, up to 12.
    const stride = Math.max(1, Math.ceil(t.scenes.length / 9)), moments = [0.8, 1.8, 3, ...t.scenes.filter((_, k) => k % stride === 0).map((c) => c.start + (c.end - c.start) * 0.7)].filter((x) => x < t.duration - 0.1).slice(0, 12), images: string[] = [];
    for (const [k, s] of moments.entries()) { const a = path.join(folder, `${k}.jpg`); await execute(ffmpeg("ffmpeg"), ["-v", "error", "-y", "-ss", s.toFixed(2), "-i", finalFile(id, i, f), "-frames:v", "1", "-vf", "scale='min(960,iw)':-2", "-q:v", "4", a]); images.push(a); }
    const n = await askChecked({
      video: id, request: p, step: "score", role: "review", skill: "review", images,
      message: `The frames are from these seconds: ${moments.map((x) => x.toFixed(1)).join(", ")}.\n\nScript and timings:\n${r.scenes.map((c, k) => `[${c.id}, ${t.scenes[k].start.toFixed(1)}s] ${c.line}`).join("\n")}\n\nSources:\n${r.sources.map((x) => `- ${x.claim}: ${x.url}`).join("\n") || "none"}${noteFor(p, "review")}\n\nReply with JSON only: {"hook": 0, "clarity": 0, "visual": 0, "pacing": 0, "originality": 0, "problems": ["..."]}`,
    }, (txt) => {
      const j = extractJson(txt) as Record<string, unknown>;
      for (const k of Object.keys(WEIGHTS)) if (typeof j[k] !== "number" || (j[k] as number) < 0 || (j[k] as number) > 100) throw new Error(`${k} must be a number from 0 to 100`);
      if (!Array.isArray(j.problems)) throw new Error("problems must be a list");
      return j as Record<string, number> & { problems: string[] };
    });
    return { score: weightedAverage(n, WEIGHTS)!, criteria: Object.fromEntries(Object.keys(WEIGHTS).map((k) => [k, n[k]])), comment: n.problems.map(String).join("\n").slice(0, 4000) };
  } finally { fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
}
export const saveReview = (id: string, author: string, r: Review) => run("INSERT INTO scores (video, author, score, criteria, comment, timestamp) VALUES (?,?,?,?,?,?)", id, author, r.score, JSON.stringify(r.criteria), r.comment, now());
export async function evaluate(id: string, p: VideoRequest, notify: (m: string) => void): Promise<string> {
  const failures = await technicalGate(id, p);
  if (failures.length) throw new Error(`Failed the technical gate: ${failures.join("; ")}`);
  notify("evaluating the quality");
  const r = await review(id, p); saveReview(id, p.providers.review, r);
  return `score ${r.score}${p.providers.review === p.providers.scenes ? " (same AI that made it; use another one in providers.review for an independent opinion)" : ""}`;
}
export function canSkipPerson(id: string, p: VideoRequest) { return (one<{ score: number }>("SELECT score FROM scores WHERE video=? AND author<>'person' ORDER BY id DESC LIMIT 1", id)?.score ?? 0) >= p.min_score; }

export function giveScore(id: string, score: number, comment = "") {
  if (!one("SELECT 1 FROM videos WHERE id=?", id)) throw new UsageError(`Video "${id}" doesn't exist.`);
  if (!(score >= 0 && score <= 100)) throw new UsageError("The score goes from 0 to 100.");
  run("INSERT INTO scores (video, author, score, comment, timestamp) VALUES (?,'person',?,?,?)", id, score, comment.slice(0, 4000), now());
}

type Metrics = Partial<Record<keyof typeof REAL_WEIGHTS, number>>;
/** Saves the result after publishing and compares it with videos from the same channel, platform, language and period. */
export function result(id: string, platform: string, language: string, period: string, m: Metrics) {
  const v = one<{ request: string }>("SELECT request FROM videos WHERE id=?", id);
  if (!v) throw new UsageError(`Video "${id}" doesn't exist.`);
  const p = JSON.parse(v.request) as VideoRequest;
  if (!p.platforms.includes(platform) || !p.languages.includes(language)) throw new UsageError("This video wasn't made for that platform and language.");
  if (!["24h", "7d", "28d"].includes(period)) throw new UsageError("The period accepts 24h, 7d or 28d.");
  const data = Object.entries(m).filter(([, x]) => x !== undefined);
  if (!data.length || data.some(([k, x]) => !(k in REAL_WEIGHTS) || !Number.isFinite(x) || x! < 0)) throw new UsageError("Enter at least one number: retention, clicks, engagement or followers.");
  run("INSERT INTO results VALUES (?,?,?,?,?,?) ON CONFLICT DO UPDATE SET metrics=excluded.metrics, timestamp=excluded.timestamp", id, platform, language, period, JSON.stringify(Object.fromEntries(data)), now());
  return realScore(id, platform, language, period);
}
export function realScore(id: string, platform: string, language: string, period: string): { score: number | null; compared: number } {
  const channel = (JSON.parse(one<{ request: string }>("SELECT request FROM videos WHERE id=?", id)!.request) as VideoRequest).channel;
  const rows = all<{ video: string; metrics: string }>("SELECT r.video, r.metrics FROM results r JOIN videos v ON v.id=r.video WHERE platform=? AND language=? AND period=? AND json_extract(v.request,'$.channel')=?", platform, language, period, channel);
  const mine = JSON.parse(rows.find((l) => l.video === id)?.metrics ?? "{}") as Metrics, others = rows.filter((l) => l.video !== id).map((l) => JSON.parse(l.metrics) as Metrics);
  const position = (k: keyof Metrics) => { const h = others.map((o) => o[k]).filter((x) => x !== undefined); return mine[k] === undefined || h.length < MIN_HISTORY ? null : h.reduce((s, x) => s + (x < mine[k]! ? 1 : x === mine[k] ? 0.5 : 0), 0) / h.length * 100; };
  return { score: weightedAverage({ retention: position("retention"), clicks: position("clicks"), engagement: position("engagement"), followers: position("followers") }, REAL_WEIGHTS), compared: others.length };
}
