// Accounts connected to each channel, and what was published where.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { accountOf, platforms } from "../platforms/index.ts";
import { publishers } from "../platforms/publishers.ts";
import { Full, type Outside, type Token, type Visibility } from "../platforms/types.ts";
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
  if (!p.authorizeUrl) throw new UsageError(`Connect ${platforms[platform].name} on the Posts screen.`);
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
    const { token, name } = await publisher(c.platform).connect!({ code, verifier: c.verifier, redirect: c.redirect });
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
/** Uses an account the person connected in a service such as Buffer. */
export async function linkAccount(channel: string, platform: string, language: string, chosen: string) {
  getChannel(channel); const p = publisher(platform);
  if (!p.outside) throw new UsageError("This platform isn't connected this way.");
  if (!Object.hasOwn(languages(), language)) throw new UsageError(`Language "${language}" doesn't exist.`);
  const a = (await p.outside()).find((x) => x.id === chosen && x.platform === platform);
  if (!a) throw new UsageError("This account isn't in Buffer any more. Check the list again.");
  if (a.problem) throw new UsageError(a.problem);
  link(channel, platform, language, a);
}
const link = (channel: string, platform: string, language: string, a: Outside) => run("INSERT INTO accounts (channel, platform, language, name, token, kids) VALUES (?,?,?,?,?,0) ON CONFLICT DO UPDATE SET name=excluded.name, token=excluded.token, kids=0", channel, platform, language, a.name, JSON.stringify({ access: "", refresh: "", expires: 0, account: a.id, organization: a.organization, limit: a.limit } satisfies Token));
/** The languages of the channel's videos. Before the first one, the ones it usually asks for. */
export function languagesOf(channel: string) {
  const used = all<{ request: string }>("SELECT request FROM videos WHERE archived=0 AND json_extract(request,'$.channel')=?", channel).flatMap((v) => (JSON.parse(v.request) as VideoRequest).languages);
  return used.length ? [...new Set(used)] : getChannel(channel, true).fallback.languages;
}
/** Tests the key and lists the accounts. With one account of each network and one language there is nothing to choose. */
export async function testOutside(channel: string) {
  getChannel(channel); const found = await publishers.tiktok.outside!(), [language, more] = languagesOf(channel);
  if (!more) for (const platform of ["tiktok", "instagram"]) { const l = found.filter((a) => a.platform === platform); if (l.length === 1 && !l[0].problem && !account(channel, platform, language)) link(channel, platform, language, l[0]); }
  return found.map(({ id, platform, name, problem }) => ({ id, platform, name, problem }));
}
/** The accounts reached through a service, with how many posts wait there. */
export const outsideAccounts = (channel: string) => all<Account>("SELECT * FROM accounts WHERE channel=?", channel).filter((a) => publishers[a.platform]?.outside).map((a) => ({ platform: a.platform, language: a.language, name: a.name, waiting: inThere(a.platform, a.token), limit: (JSON.parse(a.token) as Token).limit ?? 10 }));
const inThere = (platform: string, token: string) => { const id = (JSON.parse(token) as Token).account ?? ""; return one<{ n: number }>("SELECT COUNT(*) n FROM posts p JOIN videos v ON v.id=p.video JOIN accounts a ON a.channel=json_extract(v.request,'$.channel') AND a.platform=p.platform AND a.language=p.language WHERE p.platform=? AND p.state='done' AND p.at>? AND json_extract(a.token,'$.account')=?", platform, now(), id)!.n; };
/** When a service said it was full. It is left alone for some hours. */
const fullUntil = new Map<string, number>();
function hasRoom(a: Account) {
  if (!publisher(a.platform).outside) return true;
  const t = JSON.parse(a.token) as Token;
  return (fullUntil.get(t.account!) ?? 0) < Date.now() && inThere(a.platform, a.token) < (t.limit ?? 10);
}
/** Never includes the tokens. */
export function listAccounts(channel: string) {
  const c = getChannel(channel, true), connected = all<Account>("SELECT * FROM accounts WHERE channel=?", channel);
  const used = all<{ request: string }>("SELECT request FROM videos").map((v) => JSON.parse(v.request) as VideoRequest).filter((p) => p.channel === channel).flatMap((p) => p.languages);
  const list = [...new Set([...c.fallback.languages, ...used, ...connected.map((a) => a.language)])];
  return { id: channel, name: c.name, platforms: Object.entries(publishers).filter(([, p]) => p.authorizeUrl).map(([platform, p]) => ({ platform, missing: p.ready(), accounts: list.map((language) => { const a = connected.find((x) => x.platform === platform && x.language === language); return { language, name: a?.name ?? null, kids: a?.kids == null ? null : Boolean(a.kids), auto: a?.auto ?? null }; }) })) };
}

// ---------- Posts ----------
/** Scenes made by AI image or video models may look real, which has to be disclosed. Drawn animation doesn't. */
const looksReal = (id: string, p: VideoRequest) => { try { return readScript(id, p.languages[0]).scenes.some((s) => s.origin === "image" || s.origin === "video"); } catch { return false; } };
/** With the calendar on, the videos open to everyone on their dates, unless this one has another choice. */
const onCalendar = (p: VideoRequest) => rhythmOf(p.channel).on && (!p.visibility || p.visibility === "public");
export function listPosts(id: string, p: VideoRequest, active: boolean) {
  return p.platforms.filter((d) => Object.hasOwn(publishers, accountOf(d))).flatMap((platform) => p.languages.flatMap((language) => {
    const a = account(p.channel, platform, language), x = post(id, platform, language), { outside, onlyPublic = false } = publishers[accountOf(platform)];
    // Without an account there, these are posted by hand.
    if (outside && (x?.external_id === HAND || !a && !x)) return [];
    const planned = onCalendar(p), lost = x?.state === "sending" && !active;
    return [{ platform, language, onlyPublic, account: a?.name ?? null, configured: a?.kids != null, auto: a && p.visibility === "none" ? null : a && planned ? "public" as const : onlyPublic ? null : (a && p.visibility as Visibility) || a?.auto || null, looksReal: looksReal(id, p), state: lost ? "error" : x?.state ?? null, detail: lost ? "The upload was interrupted. Try again to continue." : x?.detail ?? null, visibility: x?.visibility ?? null, url: x?.url ?? null, at: x?.at ?? null, planned, started: Boolean(x?.session || x?.external_id), timestamp: x?.timestamp ?? null }];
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
    if (target.onlyPublic) o = { ...o, visibility: "public" };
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
    } catch (e) {
      if (e instanceof Full) { fullUntil.set((JSON.parse(a.token) as Token).account!, Date.now() + 6 * 3_600_000); run("DELETE FROM posts WHERE video=? AND platform=? AND language=?", id, platform, language); throw e; }
      set({ state: "error", detail: (e as Error).message }); throw e;
    }
  };
}
/** Sends a video to several platforms at once, open right away. What waits there for a date opens now, instead of going up twice. */
export function preparePosts(id: string, p: VideoRequest, targets: unknown, visibility: unknown) {
  if (!VISIBILITY.includes(visibility as string)) throw new UsageError("Choose who can watch: private, unlisted or public.");
  const list = (Array.isArray(targets) ? targets : []).map((t) => ({ platform: String(t?.platform ?? ""), language: String(t?.language ?? "") }));
  if (!list.length || new Set(list.map((t) => `${t.platform} ${t.language}`)).size !== list.length) throw new UsageError("Choose at least one platform.");
  const waits = (x?: Post) => x?.state === "done" && x.external_id !== HAND && (x.visibility === "private" || Date.parse(x.at ?? "") > Date.now());
  for (const { platform, language } of list) {
    const target = publisher(platform), missing = target.ready(), a = account(p.channel, platform, language), x = post(id, platform, language), name = platforms[platform].name;
    if (missing) throw new UsageError(missing);
    if (!p.platforms.includes(platform) || !p.languages.includes(language)) throw new UsageError("This video wasn't made for this platform and language.");
    if (!a) throw new UsageError(`Connect the ${platforms[accountOf(platform)].name} account for this channel and language first.`);
    if (a.kids === null) throw new UsageError("Say in the channel's publishing settings whether its videos are made for kids.");
    if (x?.state === "done" && !(waits(x) && (target.onlyPublic || visibility === "public"))) throw new UsageError(`This video is already on ${name}.`);
  }
  return async (notify: (m: string) => void) => {
    for (const { platform, language } of list) {
      const where = `${platforms[platform].name}, ${language}`, target = publisher(platform), a = account(p.channel, platform, language)!, gone = () => run("DELETE FROM posts WHERE video=? AND platform=? AND language=?", id, platform, language);
      const change = (v: Record<string, string | null>) => run(`UPDATE posts SET ${Object.keys(v).map((k) => `${k}=?`).join(", ")}, timestamp=? WHERE video=? AND platform=? AND language=?`, ...Object.values(v), now(), id, platform, language);
      const send = () => preparePost(id, p, platform, language, { visibility: visibility as string })((m) => notify(`${where}: ${m}`));
      try {
        let x = post(id, platform, language); const waited = waits(x) || Boolean(x?.external_id && x.at);
        // An upload that stopped halfway carries its old date, so it starts again.
        if (x && !x.external_id && x.at) { gone(); x = undefined; }
        if (x?.state !== "done") { await send(); x = post(id, platform, language); }
        if (!waited || !waits(x) || !(target.onlyPublic || visibility === "public")) continue;
        notify(`${where}: opening to everyone`);
        const u = { token: JSON.parse(a.token) as Token, saveToken: (t: Token) => { run("UPDATE accounts SET token=? WHERE channel=? AND platform=? AND language=?", JSON.stringify(t), p.channel, accountOf(platform), language); } };
        if (target.open && await target.open(u, x!.external_id!)) change({ visibility: "public", at: null, detail: null });
        else { if (!target.open) await target.schedule(u, x!.external_id!, null); gone(); await send(); }
      } catch (e) {
        // One that fails says why in its place, and doesn't stop the others.
        const detail = (e as Error).message;
        if (post(id, platform, language)) change({ detail });
        else run("INSERT INTO posts (video, platform, language, state, visibility, ai, detail, timestamp) VALUES (?,?,?,'error',?,0,?,?)", id, platform, language, target.onlyPublic ? "public" : visibility as string, detail, now());
        notify(`${where}: ${detail}`);
      }
    }
    // Everything went out: its day on the calendar is free for another one.
    if (Date.parse(slotOf(id) ?? "") > Date.now() && !hasToPost(id, p) && !scheduled(id).length) setSlot(id, null);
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
    if (!x.auto || !x.configured || x.state || !hasRoom(account(p.channel, x.platform, x.language)!)) continue;
    const where = `${platforms[x.platform].name}, ${x.language}`;
    try { await preparePost(id, p, x.platform, x.language, { visibility: x.auto, at: x.planned ? slotOf(id) : null })((m) => notify(`${where}: ${m}`)); notify(`${where}: published`); }
    catch (e) { notify(`${where}: ${(e as Error).message}`); }
  }
}
/** What the services did with the posts whose date came: the link of the ones that went out and the reason of the ones that didn't. */
export async function lookAtPosts() {
  const names = Object.keys(publishers).filter((d) => publishers[d].look), since = new Date(Date.now() - 3 * 86_400_000).toISOString();
  for (const x of all<Post & { video: string }>(`SELECT * FROM posts WHERE platform IN (${names.map(() => "?").join(",")}) AND state='done' AND external_id<>? AND session IS NULL AND url IS NULL AND COALESCE(at, timestamp) BETWEEN ? AND ?`, ...names, HAND, since, now())) {
    const where = [x.video, x.platform, x.language], seen = await publishers[x.platform].look!(x.external_id!);
    if (seen.state === "sent") run("UPDATE posts SET url=?, session='seen' WHERE video=? AND platform=? AND language=?", seen.url, ...where);
    else if (seen.state === "error") run("UPDATE posts SET state='error', external_id=NULL, detail=? WHERE video=? AND platform=? AND language=?", seen.detail, ...where);
    else if (seen.state === "gone") run("DELETE FROM posts WHERE video=? AND platform=? AND language=?", ...where);
  }
}
