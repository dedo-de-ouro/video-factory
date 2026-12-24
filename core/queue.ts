// The two lines of work. Scripts and narrations go in one; drawing and rendering, which take long, go in the other. They move at the same time.
import { all, one, run, stock } from "./database.ts";
import { advance, listVideos, PREPARE } from "./factory.ts";
import { PlanLimit, UsageError } from "./types.ts";

/** Where a video is on the queue screen. Null once it is finished. */
export type Stage = "preparing" | "approve" | "ready" | "creating" | null;
type Lane = "prepare" | "create";
interface Row { id: string; queued: number; held: number; place: number | null }
const ROW = "SELECT id, queued, held, place FROM videos";
const rowOf = (id: string) => one<Row>(`${ROW} WHERE id=?`, id) ?? (() => { throw new UsageError(`Video "${id}" doesn't exist.`); })();
const setting = (key: string) => one<{ value: string }>("SELECT value FROM settings WHERE key=?", key)?.value ?? "";
const setSetting = (key: string, value: string) => run("INSERT INTO settings VALUES (?,?) ON CONFLICT DO UPDATE SET value=excluded.value", key, value);
const lastPlace = () => one<{ x: number | null }>("SELECT MAX(place) x FROM videos")?.x ?? 0;
const firstPlace = () => one<{ x: number | null }>("SELECT MIN(place) x FROM videos")?.x ?? 1;
const atomically = (fn: () => void) => { const db = stock(); db.exec("BEGIN IMMEDIATE"); try { fn(); db.exec("COMMIT"); } catch (e) { db.exec("ROLLBACK"); throw e; } };

/** The videos, with their place in the lines. The ones being created come in order. */
export function listQueue() {
  const rows = new Map(all<Row>(ROW).map((r) => [r.id, r]));
  return listVideos().map((v) => {
    const r = rows.get(v.id)!, early = PREPARE.includes(v.step ?? "");
    const stage: Stage = v.step === null ? null : v.status === "waiting" ? "approve" : early ? "preparing" : r.place === null && v.status === "pending" && !v.active ? "ready" : "creating";
    return { ...v, queued: Boolean(r.queued) && !v.active, held: Boolean(r.held), place: r.place, stage };
  });
}
type Item = ReturnType<typeof listQueue>[number];
const byPlace = (a: Item, b: Item) => (a.place ?? 0) - (b.place ?? 0);
const lineOf = (l: Item[]) => l.filter((v) => v.stage === "creating" && v.queued).sort(byPlace);

export const queueState = () => ({ paused: setting("queue_paused") === "1", until: Number(setting("queue_until")) > Date.now() ? Number(setting("queue_until")) : null });

export function createQueue(say: (id: string, message: string | null) => void) {
  const busy: Record<Lane, boolean> = { prepare: false, create: false };
  let closed = false, alarm: NodeJS.Timeout | undefined;

  const next = (lane: Lane) => {
    const l = listQueue().filter((v) => v.queued && v.status !== "waiting" && v.status !== "ready");
    return lane === "prepare" ? l.filter((v) => v.stage === "preparing").sort((a, b) => a.created.localeCompare(b.created))[0] : l.filter((v) => v.stage === "creating").sort(byPlace)[0];
  };
  /** After the narration, a video goes to the end of the line, or waits for the person to send it. */
  function settle(id: string) {
    const v = listQueue().find((x) => x.id === id), r = rowOf(id);
    if (!v || v.status !== "pending" || PREPARE.includes(v.step ?? "")) return void run("UPDATE videos SET queued=0, place=? WHERE id=?", v?.stage ? r.place : null, id);
    if (r.held && r.place === null) run("UPDATE videos SET queued=0 WHERE id=?", id);
    else if (r.place === null) run("UPDATE videos SET place=? WHERE id=?", lastPlace() + 1, id);
  }
  function pump() {
    if (closed) return;
    const { paused, until } = queueState();
    clearTimeout(alarm);
    if (until) { alarm = setTimeout(pump, Math.min(until - Date.now() + 1000, 2 ** 31 - 1)); alarm.unref(); return; }
    for (const lane of ["prepare", "create"] as const) {
      if (busy[lane] || (lane === "create" && paused)) continue;
      const v = next(lane);
      if (!v) continue;
      busy[lane] = true;
      advance(v.id, (m) => say(v.id, m), lane === "prepare")
        .then(() => settle(v.id), (e) => {
          console.error(`${v.id}: ${(e as Error).message}`);
          // A full plan isn't the video's fault: it keeps its place and goes on when the plan renews.
          if (e instanceof PlanLimit) setSetting("queue_until", String(e.until)); else run("UPDATE videos SET queued=0 WHERE id=?", v.id);
        })
        .catch((e) => console.error(e))
        .finally(() => { busy[lane] = false; say(v.id, null); pump(); });
    }
  }
  /** Puts a video to work. "held" ones stop after the narration, until the person sends them. */
  function enqueue(id: string, held?: boolean) {
    const v = listQueue().find((x) => x.id === id);
    if (!v) throw new UsageError(`Video "${id}" doesn't exist.`);
    if (held !== undefined) run("UPDATE videos SET held=? WHERE id=?", held ? 1 : 0, id);
    if (v.step && !PREPARE.includes(v.step)) {
      // What comes after an approval is short, so it goes ahead of the videos still to be drawn.
      if (v.step !== "scenes" && v.place === null || ["generate", "files"].includes(v.step)) run("UPDATE videos SET place=? WHERE id=?", firstPlace() - 1, id);
      else if (v.place === null) run("UPDATE videos SET place=? WHERE id=?", lastPlace() + 1, id);
    }
    run("UPDATE videos SET queued=1 WHERE id=?", id); pump();
  }
  const idsOf = (x: unknown) => { if (!Array.isArray(x) || !x.length || x.some((i) => typeof i !== "string") || new Set(x).size !== x.length) throw new UsageError("Send ids, a list of videos without repeats."); return x as string[]; };
  const pick = (ids: string[], stage: Stage, wrong: string) => { const l = listQueue(); return ids.map((id) => { const v = l.find((x) => x.id === id); if (!v || v.stage !== stage || (stage === "creating" && !v.queued)) throw new UsageError(wrong); return v; }); };

  return {
    enqueue, pump,
    /** Ready videos go to the end of the line, in the order they came. */
    send(x: unknown) { const l = pick(idsOf(x), "ready", "Only ready videos can go to the line. Check the list again."); atomically(() => { for (const v of l) run("UPDATE videos SET place=?, queued=1 WHERE id=?", lastPlace() + 1, v.id); }); pump(); },
    /** Back to ready. Nothing already made is lost. */
    remove(x: unknown) { const l = pick(idsOf(x), "creating", "This video is already being made, or it left the line."); atomically(() => { for (const v of l) run("UPDATE videos SET place=NULL, queued=0, held=1 WHERE id=?", v.id); }); },
    order(x: unknown) {
      const ids = idsOf(x), line = lineOf(listQueue());
      if (ids.length !== line.length || line.some((v) => !ids.includes(v.id))) throw new UsageError("The line changed in the meantime. Check the order again.");
      const places = line.map((v) => v.place!);
      atomically(() => ids.forEach((id, i) => run("UPDATE videos SET place=? WHERE id=?", places[i], id)));
    },
    /** The video being made now finishes; the next ones wait. */
    pause(on: unknown) { if (typeof on !== "boolean") throw new UsageError("Set paused to true or false."); setSetting("queue_paused", on ? "1" : "0"); if (!on) setSetting("queue_until", ""); pump(); },
    /** On opening, continues what was in line and what was cut halfway. */
    start() { for (const v of listQueue()) if (v.status === "running" && !v.active) enqueue(v.id); pump(); },
    close() { closed = true; clearTimeout(alarm); },
  };
}
