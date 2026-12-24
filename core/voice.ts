import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { providers, separate } from "../providers/index.ts";
import type { Word } from "../providers/types.ts";
import { ROOT, save, languages, readJson, videoFolder } from "./config.ts";
import { authorize, recordCost } from "./ai.ts";
import { PACES, PAUSES } from "./flow.ts";
import { durationOf, execute, ffmpeg } from "./process.ts";
import type { Caption, VideoRequest, Script, Timings } from "./types.ts";

export const keyOf = (...v: unknown[]) => crypto.createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 16);

/** Splits the line into captions of up to 7 words, respecting punctuation. */
export function split(line: string): string[] {
  const p = line.split(/\s+/).filter(Boolean), output: string[] = [];
  let g: string[] = [];
  p.forEach((x, i) => {
    g.push(x);
    const end = /[.!?:…]["”»)]*$/.test(x), commaList = /[,;]$/.test(x) && g.length >= 3, remaining = /[.!?:…]$/.test(p[i + 1] ?? "");
    if (end || commaList || (g.length >= 7 && !remaining)) { output.push(g.join(" ")); g = []; }
  });
  if (g.length) output.push(g.join(" "));
  return output;
}
/** Uses the word timings when the voice provides them; otherwise splits by text length. */
export function makeCaptions(line: string, duration: number, words?: Word[]): Caption[] {
  const parts = split(line), total = line.split(/\s+/).filter(Boolean).length;
  if (words?.length === total) {
    let i = 0;
    return parts.map((text) => { const n = text.split(" ").length, l = { start: words[i].start, end: words[i + n - 1].end, text }; i += n; return l; });
  }
  const letters = parts.reduce((s, x) => s + x.length, 0);
  let t = 0;
  return parts.map((text) => { const start = t; t += duration * text.length / letters; return { start, end: t, text }; });
}

/** The language's voice, with what the person chose. */
export function voiceOf(p: VideoRequest, language: string) {
  const { name, voice, speed } = languages()[language], rate = Number.parseInt(speed, 10) + PACES[p.pace ?? "normal"];
  return { name, voice: p.voices?.[language] ?? voice, speed: `${rate < 0 ? "" : "+"}${rate}%` };
}

export async function narrate(id: string, p: VideoRequest, language: string, r: Script) {
  const folder = path.join(videoFolder(id), "voice", language), cfg = voiceOf(p, language), PAUSE = PAUSES[p.pause ?? "normal"], { provider, model } = separate(p.providers.voice), target = providers.voice[provider];
  fs.mkdirSync(folder, { recursive: true });
  const lines = await inBatches(r.scenes, 4, async (c) => {
    const mp3 = path.join(folder, `${c.id}.mp3`), stamp = path.join(folder, `${c.id}.json`), key = keyOf(c.line, p.providers.voice, cfg);
    const done = fs.existsSync(stamp) && fs.existsSync(mp3) ? readJson<{ key: string; duration: number; words?: Word[] }>(stamp) : null;
    if (done?.key === key) return { mp3, ...done };
    if (target.isPaid) authorize(id, p, null, `Voice by ${p.providers.voice}`, p.providers.voice);
    const f = await target.speak({ text: c.line, language, voice: model ?? (provider === "edge" ? cfg.voice : undefined), speed: cfg.speed, output: mp3 });
    recordCost(id, "voice", p.providers.voice, f.usd);
    const duration = await durationOf(mp3);
    if (!(duration > 0.2)) throw new Error(`The voice for scene ${c.id} came out empty.`);
    const fresh = { key, duration, words: f.words };
    save(stamp, fresh);
    return { mp3, ...fresh };
  });
  let t = 0;
  const timings: Timings = { language, duration: 0, scenes: [], captions: [] };
  r.scenes.forEach((c, i) => {
    const f = lines[i], end = t + f.duration + PAUSE;
    timings.scenes.push({ id: c.id, start: t, end });
    timings.captions.push(...makeCaptions(c.line, f.duration, f.words).map((l) => ({ start: t + l.start, end: t + l.end, text: l.text })));
    t = end;
  });
  timings.duration = t;
  const n = lines.length, music = p.music ? path.join(ROOT, "music", p.music) : null, args = ["-v", "error", "-y", ...lines.flatMap((f) => ["-i", f.mp3])];
  if (music) args.push("-stream_loop", "-1", "-i", music);
  let filterGraph = lines.map((_, i) => `[${i}]aresample=48000,aformat=channel_layouts=stereo,apad=pad_dur=${PAUSE}[p${i}];`).join("") + lines.map((_, i) => `[p${i}]`).join("") + `concat=n=${n}:v=0:a=1[voice];`;
  // The music lowers itself while someone is speaking.
  if (music) filterGraph += `[voice]asplit[v1][v2];[${n}]aresample=48000,aformat=channel_layouts=stereo,volume=0.22[m];[m][v2]sidechaincompress=threshold=0.03:ratio=6:attack=60:release=350[mb];[v1][mb]amix=inputs=2:duration=first:normalize=0[voice2];`;
  filterGraph += `[${music ? "voice2" : "voice"}]loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000,apad[s]`;
  await execute(ffmpeg("ffmpeg"), [...args, "-filter_complex", filterGraph, "-map", "[s]", "-t", t.toFixed(3), path.join(folder, "full.wav")]);
  save(path.join(folder, "timings.json"), timings);
  save(path.join(folder, "captions.srt"), srt(timings.captions));
}
const clock = (s: number) => { const ms = Math.round(s * 1000), d = (v: number, n = 2) => String(v).padStart(n, "0"); return `${d(Math.floor(ms / 3.6e6))}:${d(Math.floor(ms / 6e4) % 60)}:${d(Math.floor(ms / 1000) % 60)},${d(ms % 1000, 3)}`; };
export const srt = (l: Caption[]) => l.map((x, i) => `${i + 1}\n${clock(x.start)} --> ${clock(x.end)}\n${x.text}\n`).join("\n");

/** Runs several tasks at the same time, up to a ceiling. If one fails, waits for the open ones and reports the error. */
export async function inBatches<T, R>(items: T[], ceiling: number, fn: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const output: R[] = new Array(items.length); let i = 0, error: unknown;
  await Promise.all(Array.from({ length: Math.min(ceiling, items.length) }, async () => { while (i < items.length && !error) { const n = i++; try { output[n] = await fn(items[n], n); } catch (e) { error ??= e; } } }));
  if (error) throw error;
  return output;
}
