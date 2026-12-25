// Accounts connected to each channel, and what was published where.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { accountOf, platforms } from "../platforms/index.ts";
import { publishers } from "../platforms/publishers.ts";
import type { Token, Visibility } from "../platforms/types.ts";
import { languages, videoFolder } from "./config.ts";
import { all, now, one, run } from "./database.ts";
import { rhythmOf, setSlot, slotOf } from "./calendar.ts";
import { getChannel } from "./registry.ts";
import { readScript } from "./steps.ts";
import { UsageError, type VideoRequest } from "./types.ts";

const VISIBILITY = ["private", "unlisted", "public"];
interface Account { channel: string; platform: string; language: string; name: string; token: string; kids: number | null; auto: Visibility | null }
interface Post { platform: string; language: string; state: "sending" | "done" | "error"; visibility: Visibility; ai: number; session: string | null; external_id: string | null; url: string | null; detail: string | null; at: string | null; timestamp: string }
const account = (channel: string, platform: string, language: string) => one<Account>("SELECT * FROM accounts WHERE channel=? AND platform=? AND language=?", channel, accountOf(platform), language);
const post = (video: string, platform: string, language: string) => one<Post>("SELECT * FROM posts WHERE video=? AND platform=? AND language=?", video, platform, language);
function publisher(platform: string) {
  const p = Object.hasOwn(publishers, accountOf(platform)) ? publishers[accountOf(platform)] : null;
  if (!p) throw new UsageError(`The factory can't publish to ${platforms[platform]?.name ?? platform} by itself yet.`);
  return p;
}

// ---------- Accounts ----------
// Each connection is valid once and for 10 minutes: a page can't deliver someone else's account here.
const pending = new Map<string, { channel: string; platform: string; language: string; verifier: string; redirect: string; until: number }>();
export function startConnection(channel: string, platform: string, language: string, redirect: string) {
  getChannel(channel); const p = publisher(platform);
  if (!Object.hasOwn(languages(), language)) throw new UsageError(`Language "${language}" doesn't exist.`);
  for (const [k, v] of pending) if (v.until < Date.now()) pending.delete(k);
  const state = crypto.randomBytes(32).toString("base64url"), verifier = crypto.randomBytes(48).toString("base64url");
  const url = p.authorizeUrl({ redirect, state, verifier });
  pending.set(state, { channel, platform: accountOf(platform), language, verifier, redirect, until: Date.now() + 600_000 });
  return url;
}
/** Handles the way back from the platform. Returns the channel so the screen knows where to go. */
export async function finishConnection(state: string, code: string | null): Promise<{ channel: string | null; problem: string | null }> {
  const c = pending.get(state); pending.delete(state);
  if (!c || c.until < Date.now()) return { channel: null, problem: "This connection expired. Start again." };
  if (!code) return { channel: c.channel, problem: "The connection was canceled." };
  try {
    const { token, name } = await publisher(c.platform).connect({ code, verifier: c.verifier, redirect: c.redirect });
    // Another account may have another audience, so the choices only stay when the name is the same.
    run("INSERT INTO accounts (channel, platform, language, name, token) VALUES (?,?,?,?,?) ON CONFLICT DO UPDATE SET kids=CASE WHEN name=excluded.name THEN kids END, auto=CASE WHEN name=excluded.name THEN auto END, name=excluded.name, token=excluded.token", c.channel, c.platform, c.language, name, JSON.stringify(token));
    return { channel: c.channel, problem: null };
  } catch (e) { return { channel: c.channel, problem: (e as Error).message }; }
}
export function disconnect(channel: string, platform: string, language: string) { run("DELETE FROM accounts WHERE channel=? AND platform=? AND language=?", channel, accountOf(platform), language); }
export function accountSettings(channel: string, platform: string, language: string, kids: unknown, auto: unknown) {
  if (!account(channel, platform, language)) throw new UsageError("Connect the account first.");
  if (typeof kids !== "boolean") throw new UsageError("Say whether the videos are made for kids.");
  if (auto !== null && !VISIBILITY.includes(auto as string)) throw new UsageError("auto accepts null, private, unlisted or public.");
  run("UPDATE accounts SET kids=?, auto=? WHERE channel=? AND platform=? AND language=?", kids ? 1 : 0, auto as string | null, channel, accountOf(platform), language);
}
/** Never includes the tokens. */
export function listAccounts(channel: string) {
  const c = getChannel(channel, true), connected = all<Account>("SELECT * FROM accounts WHERE channel=?", channel);
  const used = all<{ request: string }>("SELECT request FROM videos").map((v) => JSON.parse(v.request) as VideoRequest).filter((p) => p.channel === channel).flatMap((p) => p.languages);
  const list = [...new Set([...c.fallback.languages, ...used, ...connected.map((a) => a.language)])];
  return { id: channel, name: c.name, platforms: Object.entries(publishers).map(([platform, p]) => ({ platform, missing: p.ready(), accounts: list.map((language) => { const a = connected.find((x) => x.platform === platform && x.language === language); return { language, name: a?.name ?? null, kids: a?.kids == null ? null : Boolean(a.kids), auto: a?.auto ?? null }; }) })) };
}

// ---------- Posts ----------
/** Scenes made by AI image or video models may look real, which has to be disclosed. Drawn animation doesn't. */
const looksReal = (id: string, p: VideoRequest) => { try { return readScript(id, p.languages[0]).scenes.some((s) => s.origin === "image" || s.origin === "video"); } catch { return false; } };
/** With the calendar on, the videos open to everyone on their dates, unless this one has another choice. */
const onCalendar = (p: VideoRequest) => rhythmOf(p.channel).on && (!p.visibility || p.visibility === "public");
export function listPosts(id: string, p: VideoRequest, active: boolean) {
  return p.platforms.filter((d) => Object.hasOwn(publishers, accountOf(d))).flatMap((platform) => p.languages.map((language) => {
    const a = account(p.channel, platform, language), x = post(id, platform, language), lost = x?.state === "sending" && !active;
    return { platform, language, account: a?.name ?? null, configured: a?.kids != null, auto: a && p.visibility === "none" ? null : a && onCalendar(p) ? "public" as const : (a && p.visibility as Visibility) || a?.auto || null, looksReal: looksReal(id, p), state: lost ? "error" : x?.state ?? null, detail: lost ? "The upload was interrupted. Try again to continue." : x?.detail ?? null, visibility: x?.visibility ?? null, url: x?.url ?? null, at: x?.at ?? null, planned: onCalendar(p), started: Boolean(x?.session || x?.external_id), timestamp: x?.timestamp ?? null };
  }));
}
export interface PublishOptions { visibility?: string; ai?: boolean; again?: boolean; at?: string | null }
/** Checks everything and registers the post before the first byte leaves. Returns what sends it. */
export function preparePost(id: string, p: VideoRequest, platform: string, language: string, o: PublishOptions) {
  const target = publisher(platform), missing = target.ready();
  if (missing) throw new UsageError(missing);
  if (!p.platforms.includes(platform) || !p.languages.includes(language)) throw new UsageError("This video wasn't made for this platform and language.");
  const a = account(p.channel, platform, language), name = platforms[platform].name;
  if (!a) throw new UsageError(`Connect the ${platforms[accountOf(platform)].name} account for this channel and language first.`);
  if (a.kids === null) throw new UsageError("Say in the channel's publishing settings whether its videos are made for kids.");
  let x = post(id, platform, language);
  if (x?.state === "done" && !o.again) throw new UsageError(`This video is already on ${name}.`);
  if (x && (o.again || !(x.session || x.external_id))) { run("DELETE FROM posts WHERE video=? AND platform=? AND language=?", id, platform, language); x = undefined; }
  if (!x) {
    if (!VISIBILITY.includes(o.visibility ?? "")) throw new UsageError("Choose who can watch: private, unlisted or public.");
    run("INSERT INTO posts (video, platform, language, state, visibility, ai, at, timestamp) VALUES (?,?,?,?,?,?,?,?)", id, platform, language, "sending", o.visibility!, (o.ai ?? looksReal(id, p)) ? 1 : 0, o.at ?? null, now());
  } else set({ state: "sending", detail: null });
  x = post(id, platform, language)!;
  function set(v: Record<string, string | null>) { run(`UPDATE posts SET ${Object.keys(v).map((k) => `${k}=?`).join(", ")}, timestamp=? WHERE video=? AND platform=? AND language=?`, ...Object.values(v), now(), id, platform, language); }
  return async (notify: (m: string) => void) => {
    try {
      const folder = path.join(videoFolder(id), "publish", platform, language), read = (f: string) => fs.readFileSync(path.join(folder, f), "utf8").trim();
      await target.upload({
        token: JSON.parse(a.token) as Token, saveToken: (t) => { run("UPDATE accounts SET token=? WHERE channel=? AND platform=? AND language=?", JSON.stringify(t), p.channel, accountOf(platform), language); },
        file: path.join(folder, "video.mp4"), captions: path.join(folder, "captions.srt"), title: read("title.txt"), description: read("description.txt"), tags: readScript(id, language).tags, language,
        visibility: x.visibility, at: x.at && Date.parse(x.at) > Date.now() ? x.at : null, kids: Boolean(a.kids), ai: Boolean(x.ai),
        session: x.session, saveSession: (session) => set({ session }), videoId: x.external_id, saveVideo: (external_id, url, visibility) => set({ external_id, url, visibility }), notify,
      });
      set({ state: "done", session: null, detail: null });
    } catch (e) { set({ state: "error", detail: (e as Error).message }); throw e; }
  };
}
// ---------- Dates and posts by hand ----------
const HAND = "by hand";
/** Already on a platform, with a date to open that is still to come. */
const scheduled = (id: string) => all<Post>("SELECT * FROM posts WHERE video=? AND external_id IS NOT NULL AND at IS NOT NULL", id).filter((x) => Date.parse(x.at!) > Date.now());
/** A video that opens by itself on its date can't change or go away behind the person's back. */
export function assertUnscheduled(id: string) { if (scheduled(id).length) throw new UsageError("This video has a date to open by itself. Take it off the calendar first."); }
/** Saves the date of a video. The platforms that already have it, still private, hear about it first. */
export async function setDate(id: string, p: VideoRequest, at: string | null) {
  const waiting = new Set(scheduled(id).map((x) => `${x.platform} ${x.language}`));
  for (const x of all<Post>("SELECT * FROM posts WHERE video=? AND state='done' AND external_id IS NOT NULL AND external_id<>?", id, HAND)) {
    if (!waiting.has(`${x.platform} ${x.language}`) && !(at && x.visibility === "private")) continue;
    const a = account(p.channel, x.platform, x.language);
    const name = platforms[accountOf(x.platform)].name;
    if (!a) throw new UsageError(`Connect the ${name} account for this channel and language first.`);
    const there = await publisher(x.platform).schedule({ token: JSON.parse(a.token) as Token, saveToken: (t) => { run("UPDATE accounts SET token=? WHERE channel=? AND platform=? AND language=?", JSON.stringify(t), p.channel, accountOf(x.platform), x.language); } }, x.external_id!, at).catch((e) => { throw e instanceof UsageError ? e : new UsageError(`${name} didn't answer, so the date stays as it was. Try again in a few minutes.`); });
    // The person deleted it there: it counts as never sent.
    if (!there) run("DELETE FROM posts WHERE video=? AND platform=? AND language=?", id, x.platform, x.language);
    else run("UPDATE posts SET at=?, visibility=?, timestamp=? WHERE video=? AND platform=? AND language=?", at, at ? "public" : "private", now(), id, x.platform, x.language);
  }
  setSlot(id, at);
}
export const hasToPost = (id: string, p: VideoRequest) => p.platforms.some((d) => p.languages.some((l) => post(id, d, l)?.state !== "done"));
export const handPosts = (id: string) => all<{ platform: string; language: string }>("SELECT platform, language FROM posts WHERE video=? AND external_id=?", id, HAND);
/** The person says they posted a version themselves, or takes it back. */
export function markPosted(id: string, p: VideoRequest, platform: string, language: string, done: unknown) {
  if (typeof done !== "boolean") throw new UsageError("Set done to true or false.");
  if (!p.platforms.includes(platform) || !p.languages.includes(language)) throw new UsageError("This video wasn't made for this platform and language.");
  if (!done) return void run("DELETE FROM posts WHERE video=? AND platform=? AND language=? AND external_id=?", id, platform, language, HAND);
  if (post(id, platform, language)) throw new UsageError(`This video is already on ${platforms[platform].name}.`);
  run("INSERT INTO posts (video, platform, language, state, visibility, ai, external_id, timestamp) VALUES (?,?,?,?,?,?,?,?)", id, platform, language, "done", "public", 0, HAND, now());
}
/** The files are about to change: what was half sent can't be continued with the new ones, and what nobody could see is sent again. */
export function settlePosts(id: string) {
  run("DELETE FROM posts WHERE video=? AND (external_id IS NULL OR (state='done' AND visibility='private'))", id);
  run("UPDATE posts SET state='done', detail='The captions weren''t sent. Add them on the platform.' WHERE video=? AND state<>'done'", id);
}
/** After approval, publishes where the person turned it on. A failure stays on the post and doesn't stop the others. */
export async function publishAutomatically(id: string, p: VideoRequest, notify: (m: string) => void) {
  for (const x of listPosts(id, p, true)) {
    if (!x.auto || !x.configured || x.state) continue;
    const where = `${platforms[x.platform].name}, ${x.language}`;
    try { await preparePost(id, p, x.platform, x.language, { visibility: x.auto, at: x.planned ? slotOf(id) : null })((m) => notify(`${where}: ${m}`)); notify(`${where}: published`); }
    catch (e) { notify(`${where}: ${(e as Error).message}`); }
  }
}
