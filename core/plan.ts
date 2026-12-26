// The plan of a channel with many videos: which one goes out on each day, which ones to make now and which ones can wait.
import { freeSlots, rhythmOf, setRhythm, windowOf } from "./calendar.ts";
import { one, run } from "./database.ts";
import { sendDated, swapDates } from "./factory.ts";
import { handPosts, languagesOf, listPosts, lookAtPosts, outsideAccounts, listAccounts } from "./publish.ts";
import { publishers } from "../platforms/publishers.ts";
import { listQueue, type createQueue } from "./queue.ts";
import { getChannel } from "./registry.ts";
import { readRequest } from "./factory.ts";
import { UsageError } from "./types.ts";

type Item = ReturnType<typeof listQueue>[number];
/** "waiting" is for the person; "making" is in the lines; "later" wasn't started. */
type State = "ready" | "waiting" | "making" | "stopped" | "later";
/** Three videos with an error mean something is wrong, and making more would only spend. */
const ERRORS = 3;

/** The subjects take turns, starting with the ones that have more videos, so two of the same only meet when nothing else is left. */
export function mix<T extends { series: string | null }>(l: T[], last: string | null = null): T[] {
  const left = [...Map.groupBy(l, (v) => v.series ?? "")].map(([name, items]) => ({ name, items: [...items], used: -1 })), out: T[] = [];
  while (out.length < l.length) {
    const open = left.filter((g) => g.items.length), other = open.filter((g) => g.name !== last), g = (other.length ? other : open).sort((a, b) => b.items.length - a.items.length || a.used - b.used)[0];
    out.push(g.items.shift()!); g.used = out.length; last = g.name;
  }
  return out;
}
const orderKey = (channel: string) => `order ${channel}`;
const savedOrder = (channel: string) => JSON.parse(one<{ value: string }>("SELECT value FROM settings WHERE key=?", orderKey(channel))?.value ?? "[]") as string[];

/** The videos of the channel that didn't go out yet, by what can be done with them. */
function sort(channel: string, clock = Date.now()) {
  const mine = listQueue().filter((v) => v.channelId === channel).sort((a, b) => a.created.localeCompare(b.created));
  const dated = mine.filter((v) => v.status === "ready" && Date.parse(v.slot ?? "") > clock).sort((a, b) => a.slot!.localeCompare(b.slot!));
  const open = mine.filter((v) => v.status !== "ready"), stock = open.filter((v) => v.held && v.place === null && v.status !== "error"), working = open.filter((v) => !stock.includes(v));
  const rank = (v: Item) => (v.status === "waiting" ? 0 : v.status === "error" ? 2 : 1);
  working.sort((a, b) => rank(a) - rank(b) || (a.place ?? 1e9) - (b.place ?? 1e9));
  const undated = mine.filter((v) => v.status === "ready" && !(Date.parse(v.slot ?? "") > clock) && toPost(v));
  // The order the person changed comes first; new videos go after it.
  const { order } = rhythmOf(channel), saved = savedOrder(channel), at = new Map(saved.map((id, i) => [id, i]));
  const chosen = stock.filter((v) => at.has(v.id)).sort((a, b) => at.get(a.id)! - at.get(b.id)!), rest = stock.filter((v) => !at.has(v.id)), last = [...dated, ...working, ...chosen].at(-1)?.series ?? null;
  const next = order === "mix" ? mix(rest, last) : [...Map.groupBy(rest, (v) => v.series ?? "").values()].flat();
  return { dated, working, undated, stock: [...chosen, ...next] };
}
/** Something of a finished video still has to be posted. */
function toPost(v: Item) {
  const p = readRequest(v.id), sent = listPosts(v.id, p, v.active), hand = handPosts(v.id);
  return p.platforms.some((platform) => p.languages.some((language) => !hand.some((h) => h.platform === platform && h.language === language) && !sent.some((s) => s.platform === platform && s.language === language && s.state === "done")));
}
const stateOf = (v: Item): State => (v.status === "ready" ? "ready" : v.status === "waiting" ? "waiting" : v.status === "error" ? "stopped" : v.held && v.place === null ? "later" : "making");

export function planOf(channel: string, clock = Date.now()) {
  const { name } = getChannel(channel, true), rhythm = rhythmOf(channel), { dated, working, undated, stock } = sort(channel, clock), slots = freeSlots(channel, clock);
  const row = (v: Item, slot: string | null, swap: string | null) => ({ id: v.id, title: v.title ?? v.topic, series: v.series, state: stateOf(v), active: v.active, slot, swap, stopped: v.status === "ready" && listPosts(v.id, readRequest(v.id), v.active).some((x) => x.state === "error") });
  // A swap is with the next one of the same kind, and the last one goes with the one before it.
  const beside = (l: Item[], i: number) => (l[i + 1] ?? l[i - 1])?.id ?? null;
  const items = [...dated.map((v, i) => row(v, v.slot, beside(dated, i))), ...working.filter((v) => v.status !== "error").map((v) => row(v, slots.next().value, null)), ...stock.map((v, i) => row(v, slots.next().value, beside(stock, i)))].sort((a, b) => a.slot!.localeCompare(b.slot!));
  const youtube = listAccounts(channel).platforms.find((p) => p.platform === "youtube")!, errors = working.filter((v) => v.status === "error");
  return {
    id: channel, name, rhythm, items, undated: undated.map((v) => ({ ...row(v, null, null), opens: listPosts(v.id, readRequest(v.id), v.active).some((x) => x.state === "done" && x.visibility === "private") })), stopped: errors.map((v) => row(v, null, null)), halted: rhythm.on && rhythm.ahead > 0 && errors.length >= ERRORS,
    waiting: [...working, ...stock].filter((v) => v.status === "waiting").length, work: Math.max(0, ...stock.slice(0, 1).map((v) => v.work?.next ?? 0)),
    // The first day that has no approved video.
    empty: items.find((v) => v.state !== "ready")?.slot ?? null, until: items.at(-1)?.slot ?? null,
    languages: languagesOf(channel), missing: publishers.tiktok.ready(), outside: outsideAccounts(channel), youtube: { missing: youtube.missing, accounts: youtube.accounts.filter((a) => a.name).map((a) => ({ language: a.language, name: a.name })) },
  };
}
export function changePlan(channel: string, x: Record<string, unknown>) {
  setRhythm(channel, x);
  if (x.order !== undefined) run("DELETE FROM settings WHERE key=?", orderKey(channel));
}
/** Two videos change places: the dates of the finished ones, or the order of the ones still to be made. */
export async function swap(channel: string, a: string, b: string, notify?: (id: string, m: string) => void) {
  getChannel(channel); const { dated, stock } = sort(channel), both = (l: Item[]) => [a, b].every((id) => l.some((v) => v.id === id));
  if (a === b || !(both(dated) || both(stock))) throw new UsageError("Only videos of the same kind change places: both with a date, or both still to be made.");
  if (both(dated)) return swapDates(a, b, notify);
  const ids = stock.map((v) => v.id), i = ids.indexOf(a), j = ids.indexOf(b); [ids[i], ids[j]] = [b, a];
  run("INSERT INTO settings VALUES (?,?) ON CONFLICT DO UPDATE SET value=excluded.value", orderKey(channel), JSON.stringify(ids));
}

/** The next videos to make so the days of the plan stay full. */
export function missingNow(channel: string, clock = Date.now()): string[] {
  const { on, ahead } = rhythmOf(channel);
  if (!on || !ahead) return [];
  const { dated, working, stock } = sort(channel, clock), { end, posts } = windowOf(channel, clock), errors = working.filter((v) => v.status === "error").length;
  if (errors >= ERRORS) return [];
  const have = dated.filter((v) => Date.parse(v.slot!) <= end).length + working.length - errors;
  return stock.filter((v) => v.stage === "ready").slice(0, Math.max(0, posts - have)).map((v) => v.id);
}
/** What the plan itself sent to the line. Only these come back when the person asks for less. */
const sentKey = (channel: string) => `plan sent ${channel}`;
const sentOf = (channel: string) => JSON.parse(one<{ value: string }>("SELECT value FROM settings WHERE key=?", sentKey(channel))?.value ?? "[]") as string[];
const keepSent = (channel: string, ids: string[]) => run("INSERT INTO settings VALUES (?,?) ON CONFLICT DO UPDATE SET value=excluded.value", sentKey(channel), JSON.stringify(ids));
/** The ones the plan sent, not started yet, that it doesn't need any more. The last of the line leave first. */
export function surplus(channel: string, clock = Date.now()): string[] {
  const { on, ahead } = rhythmOf(channel), { dated, working } = sort(channel, clock), { end, posts } = windowOf(channel, clock), own = new Set(sentOf(channel));
  const have = dated.filter((v) => Date.parse(v.slot!) <= end).length + working.filter((v) => v.status !== "error").length, extra = on && ahead ? Math.max(0, have - posts) : Infinity;
  const back = working.filter((v) => own.has(v.id) && v.stage === "creating" && v.queued && !v.active && v.step === "scenes" && v.status === "pending").sort((a, b) => b.place! - a.place!);
  return back.slice(0, extra).map((v) => v.id);
}
/** Keeps every plan going: sends videos to the line, fills the places that opened in the services and checks what went out. */
export function createPilot(queue: Pick<ReturnType<typeof createQueue>, "send" | "remove">, say: (id: string, m: string | null) => void) {
  let timer: NodeJS.Timeout | undefined, busy = false, again = false, closed = false;
  const attempt = async (fn: () => unknown) => { try { await fn(); } catch (e) { console.error(`Plan: ${(e as Error).message}`); } };
  /** Sends to the line what the plan needs now. */
  const fill = (channel: string) => attempt(() => { const ids = missingNow(channel), known = new Set(listQueue().filter((v) => v.status !== "ready").map((v) => v.id)); if (ids.length) { queue.send(ids); keepSent(channel, [...sentOf(channel).filter((id) => known.has(id)), ...ids]); } });
  async function tick() {
    if (closed) return;
    if (busy) return void (again = true);
    busy = true; clearTimeout(timer);
    await attempt(lookAtPosts);
    const videos = listQueue();
    for (const channel of new Set(videos.map((v) => v.channelId))) {
      if (closed || !rhythmOf(channel).on) continue;
      await fill(channel);
      for (const v of sort(channel).dated) {
        if (closed || v.active || !listPosts(v.id, readRequest(v.id), false).some((x) => x.auto && x.configured && !x.state)) continue;
        await attempt(() => sendDated(v.id, (m) => say(v.id, m))); say(v.id, null);
      }
    }
    busy = false;
    if (closed) return;
    if (again) { again = false; return void tick(); }
    timer = setTimeout(tick, 10 * 60_000); timer.unref();
  }
  return {
    tick,
    /** After the person changes the plan: what it asked for before and wasn't started comes back. */
    async follow(channel: string) { const ids = surplus(channel); if (ids.length) queue.remove(ids); await fill(channel); },
    start() { timer = setTimeout(tick, 5000); timer.unref(); },
    close() { closed = true; clearTimeout(timer); },
  };
}
