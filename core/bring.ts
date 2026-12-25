// Scripts written outside the factory. They come in as they are: no AI rewrites them.
import { speechSeconds } from "./bench.ts";
import { save, videoFolder } from "./config.ts";
import { run } from "./database.ts";
import { create, listVideos, receiveScript } from "./factory.ts";
import { getChannel } from "./registry.ts";
import { prepareRequest } from "./request.ts";
import { checkScript } from "./script.ts";
import { assertReady } from "./setup.ts";
import { checkForStyle, checkSources, EVERY, originsOf, saveAuthors } from "./steps.ts";
import { UsageError, type Script, type VideoRequest } from "./types.ts";

type Input = Record<string, unknown>;
interface Checked { script: Script; request: VideoRequest }

/** How the scenes are made comes from the script itself. */
function kindOf(r: Script): VideoRequest["scenes"] {
  const used = new Set(r.scenes.map((c) => c.origin)), [only] = used;
  if (used.size === 1 && only !== "museum") return only;
  return r.scenes[0].origin === "satellite" && [...used].every((o) => ["satellite", "museum", "code"].includes(o)) ? "satellite" : "auto";
}
async function checkOne(v: unknown, rest: Input): Promise<Checked> {
  if (typeof v !== "object" || !v || Array.isArray(v) || !("scenes" in v)) throw new Error("This isn't a script.");
  const read = checkScript(v, EVERY), request = prepareRequest({ ...rest, topic: read.title, duration: Math.min(1200, Math.max(5, speechSeconds(read))), scenes: kindOf(read) });
  const script = checkScript(v, originsOf(request));
  return { script: await checkSources(checkForStyle(script, getChannel(request.channel, true, request.style)), request), request };
}
function split(x: Input) {
  const { scripts, approved, series, ...rest } = x;
  if (!Array.isArray(scripts) || !scripts.length || scripts.length > 50) throw new UsageError("Send from 1 to 50 scripts.");
  prepareRequest({ ...rest, topic: "scripts" }); // What is wrong in the choices isn't the script's fault.
  if (series !== undefined && (!Array.isArray(series) || series.length !== scripts.length || series.some((s) => typeof s !== "string" || s.length > 60))) throw new UsageError("series must have the subject of each script, with up to 60 characters.");
  return { series: series as string[] | undefined, scripts: scripts as unknown[], approved: approved === true, rest };
}
const oneByOne = async <T, R>(l: T[], fn: (x: T) => Promise<R>) => { const out: R[] = []; for (const x of l) out.push(await fn(x)); return out; };

/** Says what each script is, or what is wrong with it. Creates nothing. */
export async function checkScripts(x: Input) {
  const { scripts, rest } = split(x), titles = new Set(listVideos().map((v) => v.title));
  return oneByOne(scripts, async (v) => {
    try { const { script: s, request } = await checkOne(v, rest); return { title: s.title, seconds: request.duration, scenes: s.scenes.length, sources: s.sources.length, here: titles.has(s.title) }; }
    catch (e) { return { error: (e as Error).message }; }
  });
}
/** Creates one video for each script. All are checked first, so an error doesn't leave half of them behind. */
export async function bringScripts(x: Input): Promise<string[]> {
  const { scripts, series, approved, rest } = split(x);
  let i = 0;
  const ready = await oneByOne(scripts, async (v) => { i++; try { return await checkOne(v, rest); } catch (e) { throw new UsageError(`Script ${i}: ${(e as Error).message}`); } });
  await assertReady(ready[0].request);
  return ready.map(({ script, request }, n) => {
    const id = create(request); if (series?.[n].trim()) run("UPDATE videos SET series=? WHERE id=?", series[n].trim(), id);
    save(`${videoFolder(id)}/script.${request.languages[0]}.json`, script); saveAuthors(id, { scenes: {}, drawings: {} });
    receiveScript(id, `${script.scenes.length} scenes, ${script.sources.length} sources`, approved);
    return id;
  });
}
