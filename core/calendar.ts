// When the finished videos of each channel go out: the days of the week and one time. One video on each of those days.
import { all, one, run } from "./database.ts";
import { getChannel } from "./registry.ts";
import { UsageError } from "./types.ts";

/** Days go from 0, Sunday, to 6. The time is the one of this computer. */
export interface Rhythm { on: boolean; days: number[]; time: string }
const USUAL: Rhythm = { on: false, days: [0, 1, 2, 3, 4, 5, 6], time: "18:00" };
/** The video still has to get there and be processed. */
const LEAD = 30 * 60_000;

export function rhythmOf(channel: string): Rhythm {
  const saved = one<{ value: string }>("SELECT value FROM settings WHERE key=?", `rhythm ${channel}`)?.value;
  return { ...USUAL, ...(saved ? JSON.parse(saved) as Partial<Rhythm> : {}) };
}
export function setRhythm(channel: string, x: Record<string, unknown>) {
  getChannel(channel);
  const r = { ...rhythmOf(channel), ...x } as Rhythm;
  if (Object.keys(x).some((k) => !Object.hasOwn(USUAL, k)) || typeof r.on !== "boolean") throw new UsageError("The calendar accepts on, days and time.");
  if (!Array.isArray(r.days) || !r.days.length || r.days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw new UsageError("Choose at least one day of the week.");
  if (typeof r.time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(r.time)) throw new UsageError("Enter the time as in 18:00.");
  run("INSERT INTO settings VALUES (?,?) ON CONFLICT DO UPDATE SET value=excluded.value", `rhythm ${channel}`, JSON.stringify({ on: r.on, days: [...new Set(r.days)].sort(), time: r.time }));
}

export const slotOf = (video: string) => one<{ slot: string | null }>("SELECT slot FROM videos WHERE id=?", video)?.slot ?? null;
export const setSlot = (video: string, at: string | null) => run("UPDATE videos SET slot=? WHERE id=?", at, video);
const dayOf = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
/** The next day of the calendar without a video of this channel. */
export function freeSlot(channel: string, clock = Date.now()): string {
  const { days, time } = rhythmOf(channel), [hour, minute] = time.split(":").map(Number), today = new Date(clock);
  const taken = new Set(all<{ slot: string }>("SELECT slot FROM videos WHERE slot IS NOT NULL AND archived=0 AND json_extract(request,'$.channel')=?", channel).map((v) => dayOf(new Date(v.slot))));
  for (let i = 0; ; i++) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i, hour, minute);
    if (days.includes(d.getDay()) && d.getTime() > clock + LEAD && !taken.has(dayOf(d))) return d.toISOString();
  }
}
