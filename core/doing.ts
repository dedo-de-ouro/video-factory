// What the factory is doing right now, for the notice that shows on every screen.
import { all } from "./database.ts";
import { benchNow } from "./bench.ts";
import { triesNow } from "./edit.ts";
import { kitsNow } from "./kit.ts";
import { labNow } from "./lab.ts";
import { listQueue, queueState } from "./queue.ts";
import { getChannel } from "./registry.ts";
import type { Progress } from "./progress.ts";
import { platforms } from "../platforms/index.ts";

/** "done" and "total" come when the parts can be counted. "id" is the video or the channel. */
export interface Doing { kind: "video" | "post" | "try" | "lab" | "bench" | "kit"; id: string; name: string; what: string; work?: Progress | null; done?: number; total?: number }
/** "start" is in how many seconds it begins, when that can be known. */
export interface Next { id: string; name: string; start: number | null; free: boolean }
/** How many of the next ones go along. The queue screen shows them all. */
const MOST = 6;

export function doing() {
  const videos = listQueue(), { paused, until } = queueState(), nameOf = (v: (typeof videos)[number]) => v.title ?? v.topic, now: Doing[] = [];
  const sending = new Map<string, string[]>();
  for (const x of all<{ video: string; platform: string }>("SELECT video, platform FROM posts WHERE state='sending'")) sending.set(x.video, [...(sending.get(x.video) ?? []), x.platform]);
  // A post left as "sending" by a factory that closed isn't being sent: only a video at work can be.
  for (const v of videos.filter((x) => x.active)) {
    const to = sending.get(v.id) ?? [];
    if (v.step !== null) now.push({ kind: "video", id: v.id, name: nameOf(v), what: v.step, work: v.work });
    else now.push(...(to.length ? to : [""]).map((p): Doing => ({ kind: "post", id: v.id, name: nameOf(v), what: p && platforms[p].name })));
  }
  for (const [id, what] of triesNow()) { const v = videos.find((x) => x.id === id); if (v) now.push({ kind: "try", id, name: nameOf(v), what }); }
  now.push(...labNow().map((x): Doing => ({ kind: "lab", id: "", name: "", ...x })), ...benchNow().map((x): Doing => ({ kind: "bench", id: "", name: "", ...x })), ...kitsNow().map((id): Doing => ({ kind: "kit", id, name: getChannel(id, true).name, what: "" })));
  // Drawings go one at a time, so each one begins when the ones ahead end.
  let ahead = Math.max(0, ...videos.filter((v) => v.active).map((v) => v.work?.drawing ?? 0));
  const line = videos.filter((v) => (v.queued || v.waiting) && !v.active).sort((a, b) => Number(Boolean(a.waiting)) - Number(Boolean(b.waiting)) || (a.place ?? 0) - (b.place ?? 0) || a.created.localeCompare(b.created)).map((v): Next => {
    const start = v.waiting || paused || until || v.step !== "scenes" ? null : ahead; if (start !== null) ahead += v.work?.drawing ?? 0;
    return { id: v.id, name: nameOf(v), start, free: Boolean(v.waiting) };
  });
  return { now, next: line.slice(0, MOST), line: line.length, ready: videos.filter((v) => v.stage === "ready").length, paused, until };
}
