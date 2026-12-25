// The accounts connected to the channels, network by network, each with its own picture.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { platforms } from "../platforms/index.ts";
import { publishers } from "../platforms/publishers.ts";
import type { Outside, Token, Visibility } from "../platforms/types.ts";
import { rhythmOf } from "./calendar.ts";
import { dataFolder, readJson } from "./config.ts";
import { all, run } from "./database.ts";
import { listGroups } from "./registry.ts";

interface Connected { channel: string; platform: string; language: string; name: string; token: string; kids: number | null; auto: Visibility | null }
/** how: "kids" when an answer is missing, "plan" when the dates decide, "hand" when it waits for the person, or who can watch right after the approval. */
export interface Place { channel: string; title: string; language: string; name: string; photo: string | null; how: "kids" | "plan" | "hand" | Visibility; posts: boolean }
const DAY = 86_400_000, HOUR = 3_600_000, MOST = 3_000_000;
const connected = () => all<Connected>("SELECT * FROM accounts");
const at = (name: string) => path.join(dataFolder(), "accounts", name);
/** The name changes with the account, so another one never shows the old picture. */
const nameOf = (a: Connected) => crypto.createHash("sha256").update(JSON.stringify([a.channel, a.platform, a.language, a.name, (JSON.parse(a.token) as Token).account ?? ""])).digest("hex").slice(0, 16);
const age = (name: string) => { try { return Date.now() - fs.statSync(at(name)).mtimeMs; } catch { return Infinity; } };
const TYPES: [string, (b: Buffer) => boolean][] = [["image/jpeg", (b) => b[0] === 0xff && b[1] === 0xd8], ["image/png", (b) => b.subarray(1, 4).toString("latin1") === "PNG"], ["image/webp", (b) => b.subarray(8, 12).toString("latin1") === "WEBP"]];
const typeOf = (b: Buffer) => TYPES.find(([, is]) => is(b))?.[0] ?? null;

/** The picture kept here, or null. */
export function photoOf(name: string): { type: string; bytes: Buffer } | null {
  if (!/^[0-9a-f]{16}$/.test(name) || !fs.existsSync(at(name))) return null;
  const bytes = fs.readFileSync(at(name)), type = typeOf(bytes); return type ? { type, bytes } : null;
}
async function download(url: string): Promise<Buffer> {
  const simulated = [process.env.YOUTUBE_API_ORIGIN, process.env.BUFFER_API_ORIGIN].some((o) => o && url.startsWith(`${o}/`));
  if (!simulated && new URL(url).protocol !== "https:") throw new Error("The address of the picture isn't safe.");
  const r = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(30_000) });
  if (!r.ok || Number(r.headers.get("content-length") ?? 0) > MOST) throw new Error(`The picture didn't come (${r.status}).`);
  const b = Buffer.from(await r.arrayBuffer()); if (b.length > MOST || !typeOf(b)) throw new Error("What came isn't a picture.");
  return b;
}
/** When each one was last asked for. One that failed waits an hour. */
const asked = new Map<string, number>(); let working: Promise<void> | null = null;
/** Brings the pictures that are missing or a day old. One that can't come leaves the old one in place. */
export function refreshPhotos(): Promise<void> | null {
  const list = connected(), old = list.filter((a) => { const n = nameOf(a); return age(n) > DAY && Date.now() - (asked.get(n) ?? 0) > HOUR; });
  if (working || !old.length) return working;
  working = (async () => {
    // One question brings all the accounts of a service.
    let there: Promise<Outside[]> | null = null;
    for (const a of old) {
      const p = publishers[a.platform], n = nameOf(a); asked.set(n, Date.now()); if (!p || p.ready()) continue;
      try {
        const token = JSON.parse(a.token) as Token;
        const url = p.outside ? (await (there ??= p.outside())).find((x) => x.id === token.account)?.photo : await p.photo?.({ token, saveToken: (t) => { run("UPDATE accounts SET token=? WHERE channel=? AND platform=? AND language=?", JSON.stringify(t), a.channel, a.platform, a.language); } });
        if (!url) continue;
        const b = await download(url); fs.mkdirSync(at(""), { recursive: true }); fs.writeFileSync(at(`${n}.new`), b); fs.renameSync(at(`${n}.new`), at(n));
      } catch (e) { console.error(`Picture of ${a.name}: ${(e as Error).message}`); }
    }
    const used = new Set(connected().map(nameOf));
    if (fs.existsSync(at(""))) for (const f of fs.readdirSync(at(""))) if (!used.has(f)) fs.rmSync(at(f), { force: true });
  })().finally(() => { working = null; });
  return working;
}

/** The picture the launch kit drew, for a channel without an account. */
function drawn(channel: string): string | null {
  const folder = path.join(dataFolder(), "channels", channel); if (!fs.existsSync(folder)) return null;
  for (const f of fs.readdirSync(folder)) if (/^kit\..+\.json$/.test(f)) try { const { photo } = readJson<{ photo?: string }>(path.join(folder, f)); if (photo) return photo; } catch { /* a kit being written */ }
  return null;
}
export function networks() {
  const looking = Boolean(refreshPhotos()), list = connected(), address = (a: Connected) => { const n = nameOf(a), days = age(n); return days === Infinity ? null : `/api/photos/${n}?v=${Math.round(fs.statSync(at(n)).mtimeMs)}`; };
  const channels = listGroups().filter((g) => !g.archived).flatMap((g) => g.channels.filter((c) => !c.archived));
  const busy = new Set(all<{ c: string }>("SELECT DISTINCT json_extract(request,'$.channel') c FROM videos WHERE archived=0").map((x) => x.c));
  const how = (a: Connected): Place["how"] => (a.kids === null ? "kids" : rhythmOf(a.channel).on ? "plan" : publishers[a.platform].onlyPublic ? "hand" : a.auto ?? "hand");
  const out = Object.keys(publishers).map((platform) => ({
    platform, missing: publishers[platform].ready(), through: publishers[platform].outside ? "Buffer" : null,
    places: channels.flatMap((c): Place[] => {
      const mine = list.filter((a) => a.channel === c.id && a.platform === platform);
      return mine.map((a) => ({ channel: c.id, title: c.name, language: a.language, name: a.name, photo: address(a), how: how(a), posts: busy.has(c.id) }));
    }),
  }));
  const pictures = Object.fromEntries(channels.map((c) => [c.id, { photo: out.flatMap((n) => n.places).find((x) => x.channel === c.id && x.photo)?.photo ?? null, drawing: drawn(c.id) }]));
  return { looking, networks: out.map((n) => ({ ...n, name: platforms[n.platform].name })), pictures };
}
/** The accounts waiting in the service, and which channel already uses each one. */
export async function outsideList() {
  const list = connected(), names = new Map(listGroups().flatMap((g) => g.channels.map((c) => [c.id, c.name])));
  return (await publishers.tiktok.outside!()).map(({ id, platform, name, problem }) => ({ id, platform, name, problem, used: list.filter((a) => a.platform === platform && (JSON.parse(a.token) as Token).account === id).map((a) => ({ channel: a.channel, title: names.get(a.channel) ?? a.channel, language: a.language })) }));
}
