// The plan of each channel: when its finished videos go out, in which order the next ones are made and how many days stay ready.
import { all, one, run } from "./database.ts";
import { getChannel } from "./registry.ts";
import { UsageError } from "./types.ts";

/** Days go from 0, Sunday, to 6. The time is the one of this computer. */
export interface Rhythm {
  on: boolean; days: number[];
  /** One video at each of these times. */
  times: string[];
  /** "mix" alternates the subjects; "series" finishes one before the next. */
  order: "mix" | "series";
  /** How many days of posts to keep ready. The factory makes only what is missing for that. Zero: the person sends the videos to the line. */
  ahead: number;
}
const USUAL: Rhythm = { on: false, days: [0, 1, 2, 3, 4, 5, 6], times: ["18:00"], order: "mix", ahead: 7 };
const DAY = 86_400_000;
/** The video still has to get there and be processed. */
const LEAD = 30 * 60_000;

export function rhythmOf(channel: string): Rhythm {
  const saved = one<{ value: string }>("SELECT value FROM settings WHERE key=?", `rhythm ${channel}`)?.value;
  if (!saved) return USUAL;
  // The first calendars had one time and made nothing by themselves. They stay that way until the person chooses.
  const { time, ...x } = JSON.parse(saved) as Partial<Rhythm> & { time?: string };
  return { ...USUAL, ...(time ? { times: [time], ahead: 0 } : {}), ...x };
}
export function setRhythm(channel: string, x: Record<string, unknown>) {
  getChannel(channel);
  const r = { ...rhythmOf(channel), ...x } as Rhythm;
  if (Object.keys(x).some((k) => !Object.hasOwn(USUAL, k)) || typeof r.on !== "boolean") throw new UsageError("The plan accepts on, days, times, order and ahead.");
  if (!Array.isArray(r.days) || !r.days.length || r.days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw new UsageError("Choose at least one day of the week.");
  if (!Array.isArray(r.times) || !r.times.length || r.times.length > 3) throw new UsageError("Choose from 1 to 3 videos a day.");
  if (r.times.some((t) => typeof t !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(t))) throw new UsageError("Enter the time as in 18:00.");
  if (new Set(r.times).size !== r.times.length) throw new UsageError("Each video of the day needs its own time.");
  if (r.order !== "mix" && r.order !== "series") throw new UsageError("order accepts mix or series.");
  if (![0, 3, 7, 14].includes(r.ahead)) throw new UsageError("ahead accepts 0, 3, 7 or 14 days.");
  run("INSERT INTO settings VALUES (?,?) ON CONFLICT DO UPDATE SET value=excluded.value", `rhythm ${channel}`, JSON.stringify({ on: r.on, days: [...new Set(r.days)].sort(), times: [...r.times].sort(), order: r.order, ahead: r.ahead }));
}

export const slotOf = (video: string) => one<{ slot: string | null }>("SELECT slot FROM videos WHERE id=?", video)?.slot ?? null;
export const setSlot = (video: string, at: string | null) => run("UPDATE videos SET slot=? WHERE id=?", at, video);
const dayOf = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
/** The next places in the calendar without a video of this channel. A day never gets more videos than the plan says, whatever their time. */
export function* freeSlots(channel: string, clock = Date.now()): Generator<string, never> {
  const { days, times } = rhythmOf(channel), today = new Date(clock);
  const taken = all<{ slot: string }>("SELECT slot FROM videos WHERE slot IS NOT NULL AND archived=0 AND json_extract(request,'$.channel')=?", channel).map((v) => new Date(v.slot)), perDay = Map.groupBy(taken, dayOf), exact = new Set(taken.map((d) => d.getTime()));
  for (let i = 0; ; i++) {
    const at = (t: string) => { const [hour, minute] = t.split(":").map(Number); return new Date(today.getFullYear(), today.getMonth(), today.getDate() + i, hour, minute); }, day = at("12:00");
    if (!days.includes(day.getDay())) continue;
    const room = times.length - (perDay.get(dayOf(day))?.length ?? 0);
    yield* times.map(at).filter((d) => d.getTime() > clock + LEAD && !exact.has(d.getTime())).slice(0, Math.max(0, room)).map((d) => d.toISOString());
  }
}
export const freeSlot = (channel: string, clock = Date.now()) => freeSlots(channel, clock).next().value;
/** Until when the plan wants videos ready, and how many posts fit until then. */
export function windowOf(channel: string, clock = Date.now()) {
  const { days, times, ahead } = rhythmOf(channel), end = clock + ahead * DAY;
  let posts = 0;
  for (let i = 0; i <= ahead; i++) { const d = new Date(clock); d.setDate(d.getDate() + i); if (days.includes(d.getDay())) for (const t of times) { const [h, m] = t.split(":").map(Number), x = d.setHours(h, m, 0, 0); if (x > clock + LEAD && x <= end) posts++; } }
  return { end, posts };
}
