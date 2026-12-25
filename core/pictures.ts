// A small picture of each scene, to choose from. It comes from the preview or, while there is none, from the drawing alone.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { compose, projectFolder } from "../composition/compose.ts";
import { snapshot } from "../composition/hyperframes.ts";
import { readJson, save, videoFolder } from "./config.ts";
import { stateOf } from "./factory.ts";
import { execute, ffmpeg } from "./process.ts";
import { formatsOf } from "./request.ts";
import { drawnFor, sceneStates } from "./steps.ts";
import type { Timings, VideoRequest } from "./types.ts";
import { inBatches } from "./voice.ts";

type Studio = ReturnType<typeof drawnFor>;
const at = (id: string, ...p: string[]) => path.join(videoFolder(id), ...p);
const soloId = (id: string, scene: string, name: string) => path.join(id, "try", "work", `${scene}-${name}`);
export const dropSolo = (id: string, scene: string, name: string) => fs.rmSync(videoFolder(soloId(id, scene, name)), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
/** A project with only this scene, beside the video. */
export async function soloProject(id: string, p: VideoRequest, { r, t }: Pick<Studio, "r" | "t">, i: number, name: string, html: string): Promise<string> {
  const c = r.scenes[i], { start, end } = t.scenes[i], seconds = end - start, language = p.languages[0], inner = soloId(id, c.id, name), folder = videoFolder(inner);
  dropSolo(id, c.id, name);
  save(path.join(folder, `script.${language}.json`), { ...r, scenes: [c] });
  save(path.join(folder, "voice", language, "timings.json"), { language, duration: seconds, scenes: [{ id: c.id, start: 0, end: seconds }], captions: t.captions.filter((l) => l.start >= start - 1e-6 && l.start < end - 1e-6).map((l) => ({ ...l, start: l.start - start, end: l.end - start })) } satisfies Timings);
  await execute(ffmpeg("ffmpeg"), ["-v", "error", "-y", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", seconds.toFixed(3), path.join(folder, "voice", language, "full.wav")]);
  save(path.join(folder, "scenes", `${c.id}.html`), html);
  await compose(inner, p, language, formatsOf(p)[0]);
  return inner;
}
export async function soloPicture(inner: string, p: VideoRequest, output: string) {
  const language = p.languages[0], { duration } = readJson<Timings>(at(inner, "voice", language, "timings.json"));
  const png = await snapshot(projectFolder(inner, language, formatsOf(p)[0]), Number((duration * .8).toFixed(1)), at(inner, "shot"));
  await execute(ffmpeg("ffmpeg"), ["-v", "error", "-y", "-i", png, "-vf", "scale='min(720,iw)':-2", "-q:v", "4", output]);
}

const busy = new Map<string, Promise<Record<string, string>>>();
/** The name of the picture of each scene, by the id of the scene. Two pages asking at once share the work. */
export function scenePictures(id: string, p: VideoRequest): Promise<Record<string, string>> {
  const now = busy.get(id) ?? make(id, p).finally(() => busy.delete(id));
  busy.set(id, now); return now;
}
async function make(id: string, p: VideoRequest) {
  const output: Record<string, string> = {}, file = (name: string) => at(id, "pictures", name), film = at(id, "preview", `${formatsOf(p)[0].replace(":", "x")}.mp4`), over = (s: string) => ["done", "waiting"].includes(stateOf(id, s));
  const jobs: { scene: string; name: string; run: (to: string) => Promise<unknown> }[] = [];
  if (over("preview") && fs.existsSync(film)) {
    const version = Math.round(fs.statSync(film).mtimeMs).toString(36);
    for (const c of readJson<Timings>(at(id, "voice", p.languages[0], "timings.json")).scenes) jobs.push({ scene: c.id, name: `${c.id}-${version}.jpg`, run: (to) => execute(ffmpeg("ffmpeg"), ["-v", "error", "-y", "-ss", (c.start + (c.end - c.start) * .8).toFixed(2), "-i", film, "-frames:v", "1", "-vf", "scale='min(480,iw)':-2", "-q:v", "5", to]) });
  } else if (stateOf(id, "scenes") === "error") {
    const studio = drawnFor(id, p);
    for (const [i, c] of sceneStates(id, p, false).entries()) if (c.drawn && c.ready) {
      const html = fs.readFileSync(at(id, "scenes", `${c.id}.html`), "utf8");
      jobs.push({ scene: c.id, name: `${c.id}-${crypto.createHash("sha256").update(html).digest("hex").slice(0, 10)}.jpg`, run: async (to) => { try { await soloPicture(await soloProject(id, p, studio, i, "picture", html), p, to); } finally { dropSolo(id, c.id, "picture"); } } });
    }
  }
  if (!jobs.length) return output;
  fs.mkdirSync(at(id, "pictures"), { recursive: true });
  // One picture that can't be taken doesn't hide the others.
  await inBatches(jobs, 3, async ({ scene, name, run }) => { if (!fs.existsSync(file(name))) await run(file(name)).catch((e) => console.error(`Picture of ${scene}: ${(e as Error).message}`)); if (fs.existsSync(file(name))) output[scene] = name; });
  for (const f of fs.readdirSync(at(id, "pictures"))) if (!jobs.some((j) => j.name === f)) fs.rmSync(file(f), { force: true });
  return output;
}
