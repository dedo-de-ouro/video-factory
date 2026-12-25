// The three lines of work, which move at the same time: scripts and narrations, drawings, and renders with what comes after. So a video that was approved never waits for the drawing of another.
import { all, one, run, stock } from "./database.ts";
import { aiFor, standIn } from "./ais.ts";
import { advance, listVideos, passOn, PREPARE, readRequest, ROLE_OF } from "./factory.ts";
import { Busy, PlanLimit, UsageError } from "./types.ts";

/** Where a video is on the queue screen. Null once it is finished. */
export type Stage = "preparing" | "approve" | "ready" | "creating" | null;
type Lane = "prepare" | "draw" | "finish";
const FINISH = ["preview", "generate", "score", "files"], WORK: Record<Lane, string[]> = { prepare: PREPARE, draw: ["scenes"], finish: FINISH };
interface Row { id: string; queued: number; held: number; place: number | null; wait: string | null }
const ROW = "SELECT id, queued, held, place, wait FROM videos";
const rowOf = (id: string) => one<Row>(`${ROW} WHERE id=?`, id) ?? (() => { throw new UsageError(`Video "${id}" doesn't exist.`); })();
const setting = (key: string) => one<{ value: string }>("SELECT value FROM settings WHERE key=?", key)?.value ?? "";
const setSetting = (key: string, value: string) => run("INSERT INTO settings VALUES (?,?) ON CONFLICT DO UPDATE SET value=excluded.value", key, value);
const lastPlace = () => one<{ x: number | null }>("SELECT MAX(place) x FROM videos")?.x ?? 0;
const firstPlace = () => one<{ x: number | null }>("SELECT MIN(place) x FROM videos")?.x ?? 1;
const atomically = (fn: () => void) => { const db = stock(); db.exec("BEGIN IMMEDIATE"); try { fn(); db.exec("COMMIT"); } catch (e) { db.exec("ROLLBACK"); throw e; } };

const MINUTE = 60_000, HOUR = 60 * MINUTE;
/** A step waiting for a free AI. Without "retry", it waits for the person. "spent" is when the free requests of the day are over. */
interface Waiting { step: string; since: number; retry: number | null; spent: boolean }
const waitingOf = (id: string) => { const w = rowOf(id).wait; return w ? JSON.parse(w) as Waiting : null; };
const setWaiting = (id: string, w: Waiting | null) => run("UPDATE videos SET wait=? WHERE id=?", w && JSON.stringify(w), id);
const deadlineOf = (id: string, w: Waiting) => (readRequest(id).wait === "hour" && standIn() ? w.since + HOUR : null);
/** The free AIs are crowded: tries again later, each time waiting longer, since every try uses one of the day's requests. */
function postpone(id: string, e: Busy) {
  const step = listVideos().find((v) => v.id === id)!.step!, last = waitingOf(id), clock = Date.now(), w: Waiting = { step, since: last?.step === step ? last.since : clock, retry: null, spent: Boolean(e.until) };
  const { wait } = readRequest(id), deadline = deadlineOf(id, w), next = Math.max(clock + Math.min(Math.max(clock - w.since, 10 * MINUTE), 2 * HOUR), e.until ?? 0);
  if (deadline && (clock >= deadline || (e.until ?? 0) > deadline) && passOn(id)) return void setWaiting(id, null);
  if (wait === "day" || (deadline && clock < deadline)) return void setWaiting(id, { ...w, retry: Math.min(next, deadline ?? Infinity) });
  setWaiting(id, w); run("UPDATE videos SET queued=0 WHERE id=?", id);
}

/** The videos, with their place in the lines. The ones being created come in order. */
export function listQueue() {
  const rows = new Map(all<Row>(ROW).map((r) => [r.id, r]));
  return listVideos().map((v) => {
    const r = rows.get(v.id)!, early = PREPARE.includes(v.step ?? "");
    const stage: Stage = v.step === null ? null : v.status === "waiting" ? "approve" : early ? "preparing" : r.place === null && v.status === "pending" && !v.active ? "ready" : "creating";
    const w = !v.active && v.status === "pending" && r.wait ? JSON.parse(r.wait) as Waiting : null;
    const waiting = w && w.step === v.step && (w.retry === null || w.retry > Date.now()) ? { retry: w.retry, spent: w.spent, deadline: deadlineOf(v.id, w), then: standIn()?.name ?? null } : null;
    return { ...v, waiting, queued: Boolean(r.queued) && !v.active, held: Boolean(r.held), place: r.place, stage };
  });
}
type Item = ReturnType<typeof listQueue>[number];
const byPlace = (a: Item, b: Item) => (a.place ?? 0) - (b.place ?? 0);
const lineOf = (l: Item[]) => l.filter((v) => v.stage === "creating" && v.queued && !v.waiting).sort(byPlace);

export const queueState = () => ({ paused: setting("queue_paused") === "1", until: Number(setting("queue_until")) > Date.now() ? Number(setting("queue_until")) : null });

export function createQueue(say: (id: string, message: string | null) => void) {
  const busy: Record<Lane, boolean> = { prepare: false, draw: false, finish: false };
  let closed = false, alarm: NodeJS.Timeout | undefined;

  const next = (lane: Lane) => {
    const l = listQueue().filter((v) => v.queued && !v.waiting && v.status !== "waiting" && WORK[lane].includes(v.step ?? ""));
    return l.sort(lane === "prepare" ? (a, b) => a.created.localeCompare(b.created) : byPlace)[0];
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
    const soonest = Math.min(...listQueue().flatMap((v) => (v.queued && v.waiting?.retry ? [v.waiting.retry] : [])));
    if (soonest < Infinity) { alarm = setTimeout(pump, Math.max(0, soonest - Date.now()) + 1000); alarm.unref(); }
    for (const lane of ["prepare", "draw", "finish"] as const) {
      if (busy[lane] || (lane === "draw" && paused)) continue;
      const v = next(lane);
      if (!v) continue;
      busy[lane] = true;
      advance(v.id, (m) => say(v.id, m), WORK[lane])
        .then(() => { setWaiting(v.id, null); settle(v.id); }, (e) => {
          console.error(`${v.id}: ${(e as Error).message}`);
          if (e instanceof Busy && readRequest(v.id).wait) return postpone(v.id, e);
          setWaiting(v.id, null);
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
    // Whoever waits for a free AI tries at once.
    const w = waitingOf(id); if (w) setWaiting(id, { ...w, retry: 0 });
    run("UPDATE videos SET queued=1 WHERE id=?", id); pump();
  }
  /** The person doesn't want to wait for a free AI any more, or gives a step that stopped to another one. */
  function pass(id: string, ai = "") {
    const v = listQueue().find((x) => x.id === id), chosen = ai ? aiFor(ai) : null;
    if (ai && !chosen) throw new UsageError("This AI isn't on the list.");
    if (!v?.waiting && v?.status !== "error") throw new UsageError("This video isn't waiting for a free AI any more.");
    const role = ROLE_OF[v.step ?? ""];
    // The same AI only tries again.
    if (chosen && role && readRequest(id).providers[role] === chosen.provider) return enqueue(id);
    if (!passOn(id, chosen ?? undefined)) throw new UsageError("There is no other AI to do this step. Register Claude or Codex on the AIs screen.");
    setWaiting(id, null); enqueue(id);
  }
  const idsOf = (x: unknown) => { if (!Array.isArray(x) || !x.length || x.some((i) => typeof i !== "string") || new Set(x).size !== x.length) throw new UsageError("Send ids, a list of videos without repeats."); return x as string[]; };
  const pick = (ids: string[], stage: Stage, wrong: string) => { const l = listQueue(); return ids.map((id) => { const v = l.find((x) => x.id === id); if (!v || v.stage !== stage || (stage === "creating" && !v.queued)) throw new UsageError(wrong); return v; }); };

  return {
    enqueue, pass, pump,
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
    /** The videos being made now finish; the next ones wait to be drawn. */
    pause(on: unknown) { if (typeof on !== "boolean") throw new UsageError("Set paused to true or false."); setSetting("queue_paused", on ? "1" : "0"); if (!on) setSetting("queue_until", ""); pump(); },
    /** On opening, continues what was in line and what was cut halfway. */
    start() { for (const v of listQueue()) if (v.status === "running" && !v.active) enqueue(v.id); pump(); },
    close() { closed = true; clearTimeout(alarm); },
  };
}
