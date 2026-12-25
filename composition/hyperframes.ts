import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../core/config.ts";
import { execute, ffmpeg, findChrome } from "../core/process.ts";
import type { Format } from "../core/types.ts";

const CLI = path.join(ROOT, "node_modules/hyperframes/bin/hyperframes.mjs");
function environment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, HYPERFRAMES_NO_TELEMETRY: "1", DO_NOT_TRACK: "1", HYPERFRAMES_NO_WARM_CHECK: "1" };
  // Whoever renders the video doesn't need the keys.
  for (const k of ["OPENROUTER_API_KEY", "PEXELS_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "YOUTUBE_CLIENT_ID", "YOUTUBE_CLIENT_SECRET", "BUFFER_API_KEY"]) delete env[k];
  env.PATH = `${path.dirname(ffmpeg("ffmpeg"))}${path.delimiter}${process.env.PATH ?? process.env.Path ?? ""}`;
  delete env.Path;
  const chrome = findChrome();
  if (chrome) env.HYPERFRAMES_BROWSER_PATH = chrome;
  return env;
}
/** Windows refuses to rename over a file that is open, such as a preview playing in the panel, but lets it be deleted first. */
export function replaceFile(from: string, to: string) { fs.rmSync(to, { force: true, maxRetries: 5, retryDelay: 200 }); fs.renameSync(from, to); }
export const generateVideo = async (project: string, output: string, draft = false) => {
  const fresh = path.join(path.dirname(output), `new-${path.basename(output)}`);
  fs.mkdirSync(path.dirname(output), { recursive: true }); fs.rmSync(fresh, { force: true });
  await execute(process.execPath, [CLI, "render", project, "-o", fresh, "--quality", draft ? "draft" : "high"], { env: environment(), timeoutMs: 3_600_000 });
  replaceFile(fresh, output);
};

/** Takes a picture of one moment and returns the file. */
export async function snapshot(project: string, seconds: number, folder: string) {
  await execute(process.execPath, [CLI, "snapshot", project, "--at", String(seconds), "--no-end", "--keep", "-o", folder], { env: environment(), timeoutMs: 180_000 });
  return path.join(folder, `at-${seconds}s.png`);
}

export interface Finding { scene: string | null; serious: boolean; code: string; message: string; tip: string }
type Report = Record<string, { findings?: { code: string; severity: string; message: string; fixHint?: string; text?: string }[] }>;
/** Translates the HyperFrames report and says which scene each problem belongs to. */
export function readFindings(j: Report, scenes: string[]): Finding[] {
  const output: Finding[] = [];
  for (const group of ["lint", "runtime", "layout", "motion", "contrast"]) for (const a of j[group]?.findings ?? []) {
    const everything = JSON.stringify(a), scene = scenes.find((c) => new RegExp(`compositions/${c}\\.html|(stage|scene)-${c}(?![a-z0-9])`).test(everything)) ?? null, margin = a.code === "outside_safe_zone";
    if (a.severity === "info") continue;
    output.push({ scene, serious: a.severity === "error" || margin, code: a.code, message: `${a.message}${a.text ? ` Text: "${a.text}"` : ""}`, tip: a.fixHint ?? "" });
  }
  return output;
}
/** The moments to measure, spread over the video. While the camera falls into a place, things pass by the edges on purpose, so those moments move to right after it. */
export function samplesOf(html: string, count: number): string[] {
  const falls = [...html.matchAll(/FactoryDive\(tl,"[^"]*","[^"]*",([\d.]+),[\d.]+,[\d.]+,([\d.]+)\)/g)].map((m) => [Number(m[1]) - 0.5, Number(m[1]) + Number(m[2]) + 0.1]), duration = Number(/data-composition-id="primary"[^>]*data-duration="([\d.]+)"/.exec(html)?.[1]);
  if (!falls.length || !duration) return ["--samples", String(count)];
  return ["--at", Array.from({ length: count }, (_, i) => { const at = (i + 0.5) * duration / count, fall = falls.find(([a, b]) => at > a && at < b); return Number((fall ? fall[1] : at).toFixed(3)); }).join()];
}
/** Checks the project in the browser: code errors, cut or overlapping text, and contrast. */
export async function check(project: string, format: Format, scenes: string[]): Promise<Finding[]> {
  const r = await execute(process.execPath, [CLI, "check", project, "--json", "--no-cache", ...samplesOf(fs.readFileSync(path.join(project, "index.html"), "utf8"), Math.min(40, Math.max(9, scenes.length * 3))), ...(format === "9:16" ? [] : ["--safe-zone", "standard"])], { env: environment(), timeoutMs: 600_000, allowError: true });
  const i = r.output.indexOf("{"), f = r.output.lastIndexOf("\n}");
  let j: Report;
  try { j = JSON.parse(r.output.slice(i, f + 2)); } catch { throw new Error(`The HyperFrames check failed: ${(r.error || r.output).slice(-600)}`); }
  return readFindings(j, scenes);
}
