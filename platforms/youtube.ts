// Rules checked in December 2026: developers.google.com/youtube/v3/docs/videos/insert and /guides/using_resumable_upload_protocol
import crypto from "node:crypto";
import fs from "node:fs/promises";
import { UsageError } from "../core/types.ts";
import type { Publisher, Token, Upload, Visibility } from "./types.ts";

// The only scope that covers uploading, sending captions and reading the channel's name.
const SCOPE = "https://www.googleapis.com/auth/youtube.force-ssl", CHUNK = 16 * 1024 * 1024;
/** YOUTUBE_API_ORIGIN points to a simulated server in the tests. */
const server = (host: string) => process.env.YOUTUBE_API_ORIGIN || `https://${host}`;
const ready = () => (process.env.YOUTUBE_CLIENT_ID && process.env.YOUTUBE_CLIENT_SECRET ? null : "YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET are missing from the .env file");
const client = () => { const m = ready(); if (m) throw new UsageError(m); return { client_id: process.env.YOUTUBE_CLIENT_ID!, client_secret: process.env.YOUTUBE_CLIENT_SECRET! }; };
const RECONNECT = "YouTube no longer accepts this connection. Connect the account again in Channels.";
const EXPLAIN: Record<string, string> = {
  quotaExceeded: "The daily YouTube limit was reached. Try again tomorrow.",
  uploadLimitExceeded: "This YouTube channel reached its upload limit. Try again tomorrow.",
  youtubeSignupRequired: "This Google account doesn't have a YouTube channel yet.",
};

async function failure(r: Response): Promise<Error> {
  const t = await r.text();
  if (r.status >= 500) return new Error(`YouTube is unavailable (${r.status}).`);
  if (r.status === 401) return new UsageError(RECONNECT);
  let e: { message?: string; errors?: { reason?: string }[] } | undefined;
  try { e = (JSON.parse(t) as { error?: typeof e }).error; } catch { /* not JSON */ }
  return new UsageError(EXPLAIN[e?.errors?.[0]?.reason ?? ""] ?? `YouTube refused it (${r.status}): ${(e?.message ?? t).slice(0, 300)}`);
}
async function askToken(body: Record<string, string>) {
  const r = await fetch(`${server("oauth2.googleapis.com")}/token`, { method: "POST", redirect: "error", signal: AbortSignal.timeout(30_000), body: new URLSearchParams({ ...client(), ...body }) });
  const j = await r.json().catch(() => ({})) as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error?: string; error_description?: string };
  if (j.error === "invalid_grant") throw new UsageError(RECONNECT);
  if (!r.ok || !j.access_token) throw new UsageError(`Google refused the connection: ${j.error_description ?? j.error ?? r.status}`);
  return j;
}
const expiry = (seconds = 3600) => Date.now() + (seconds - 120) * 1000;
async function bearer(u: Pick<Upload, "token" | "saveToken">) {
  if (Date.now() >= u.token.expires) {
    const j = await askToken({ grant_type: "refresh_token", refresh_token: u.token.refresh });
    u.token = { access: j.access_token!, refresh: j.refresh_token ?? u.token.refresh, expires: expiry(j.expires_in) };
    u.saveToken(u.token);
  }
  return `Bearer ${u.token.access}`;
}

/** Opens an upload. Nothing exists on YouTube until all the bytes arrive. */
async function openSession(u: Upload, route: string, size: number, type: string, body: unknown): Promise<string> {
  const r = await fetch(`${server("www.googleapis.com")}/upload/youtube/v3/${route}&uploadType=resumable`, { method: "POST", redirect: "error", signal: AbortSignal.timeout(60_000), headers: { Authorization: await bearer(u), "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Length": String(size), "X-Upload-Content-Type": type }, body: JSON.stringify(body) });
  if (!r.ok) throw await failure(r);
  const url = new URL(r.headers.get("location") ?? "about:blank");
  // The access token may only go to Google.
  if (process.env.YOUTUBE_API_ORIGIN ? url.origin !== process.env.YOUTUBE_API_ORIGIN : url.protocol !== "https:" || !url.hostname.endsWith(".googleapis.com")) throw new Error("YouTube pointed to an unexpected address.");
  return url.href;
}
class Expired extends UsageError {}
/** Sends in chunks. After a failure it asks how much arrived and continues from there. */
async function sendBytes(u: Upload, url: string, path: string, type: string, notify: (percent: number) => void): Promise<unknown> {
  const file = await fs.open(path), total = (await file.stat()).size;
  try {
    let sent: number | null = null;
    for (let failures = 0; ;) {
      try {
        const size: number = sent === null ? 0 : Math.min(CHUNK, total - sent), body = new Uint8Array(size);
        if (size) await file.read(body, 0, size, sent);
        const r: Response = await fetch(url, { method: "PUT", redirect: "manual", signal: AbortSignal.timeout(600_000), headers: { Authorization: await bearer(u), "Content-Type": type, "Content-Range": size ? `bytes ${sent}-${sent! + size - 1}/${total}` : `bytes */${total}` }, body });
        if (r.ok) return await r.json();
        if (r.status === 404 || r.status === 410) throw new Expired("The interrupted upload expired. Check YouTube Studio to see if the video is there before trying again.");
        if (r.status !== 308) throw await failure(r);
        const next = Number(r.headers.get("range")?.match(/-(\d+)$/)?.[1] ?? -1) + 1;
        if (size && next <= sent!) throw new Error("YouTube stopped receiving the file.");
        if (size) failures = 0;
        sent = next; notify(Math.floor(sent / total * 100));
      } catch (e) {
        if (e instanceof UsageError || ++failures > 5) throw e;
        sent = null;
        await new Promise((ok) => setTimeout(ok, process.env.YOUTUBE_API_ORIGIN ? 1 : 1000 * 2 ** failures));
      }
    }
  } finally { await file.close(); }
}

/** YouTube refuses < and >, and counts tags with quotes and commas up to 500 characters. */
const clean = (t: string) => t.replace(/[<>]/g, "");
export function fitTags(tags: string[]) {
  let n = 0;
  return [...new Set(tags.map((t) => clean(t).replace(/[,"]/g, "").trim()).filter((t) => t.length > 1 && t.length <= 100))].filter((t) => (n += t.length + 3) <= 500);
}

/** Changes who can watch a video that is still private. False means it isn't there any more. */
async function changeStatus(u: Pick<Upload, "token" | "saveToken">, videoId: string, change: { privacyStatus: Visibility; publishAt?: string }): Promise<boolean> {
  const url = `${server("www.googleapis.com")}/youtube/v3/videos?part=status`, ask = async (more: string, o: RequestInit) => { const r = await fetch(url + more, { redirect: "error", signal: AbortSignal.timeout(30_000), ...o, headers: { ...o.headers, Authorization: await bearer(u) } }); if (!r.ok) throw await failure(r); return r.json() as Promise<{ items?: { status: Record<string, unknown> }[] }>; };
  const status = (await ask(`&id=${encodeURIComponent(videoId)}`, {})).items?.[0]?.status;
  if (!status) return false;
  if (status.privacyStatus !== "private" && change.privacyStatus === "public") return true;
  if (status.privacyStatus !== "private") throw new UsageError("This video is already open on YouTube. Only a private one can wait for a date.");
  // What isn't sent goes back to YouTube's default, so the other choices go along.
  const kept = Object.fromEntries(["embeddable", "license", "publicStatsViewable", "selfDeclaredMadeForKids", "containsSyntheticMedia"].filter((k) => status[k] !== undefined).map((k) => [k, status[k]]));
  const now = await ask("", { method: "PUT", headers: { "Content-Type": "application/json; charset=UTF-8" }, body: JSON.stringify({ id: videoId, status: { ...kept, ...change } }) }) as { status?: { privacyStatus?: Visibility } };
  if (change.privacyStatus === "public" && now.status?.privacyStatus === "private") throw new UsageError("YouTube kept this video private. Check it in YouTube Studio.");
  return true;
}
export const youtube: Publisher = {
  ready,
  authorizeUrl({ redirect, state, verifier }) {
    const q = new URLSearchParams({ client_id: client().client_id, redirect_uri: redirect, response_type: "code", scope: SCOPE, state, code_challenge: crypto.createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", access_type: "offline", prompt: "consent select_account" });
    return `${server("accounts.google.com")}/o/oauth2/v2/auth?${q}`;
  },
  async connect({ redirect, code, verifier }) {
    const j = await askToken({ grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: redirect });
    if (!j.scope?.split(" ").includes(SCOPE) || !j.refresh_token) throw new UsageError("YouTube access wasn't allowed. Connect again and tick the YouTube permission.");
    const token: Token = { access: j.access_token!, refresh: j.refresh_token, expires: expiry(j.expires_in) };
    const r = await fetch(`${server("www.googleapis.com")}/youtube/v3/channels?part=snippet&mine=true`, { redirect: "error", signal: AbortSignal.timeout(30_000), headers: { Authorization: `Bearer ${token.access}` } });
    if (!r.ok) throw await failure(r);
    const name = ((await r.json()) as { items?: { snippet: { title: string } }[] }).items?.[0]?.snippet.title;
    if (!name) throw new UsageError(EXPLAIN.youtubeSignupRequired);
    return { token, name };
  },
  async photo(u) {
    const r = await fetch(`${server("www.googleapis.com")}/youtube/v3/channels?part=snippet&mine=true`, { redirect: "error", signal: AbortSignal.timeout(30_000), headers: { Authorization: await bearer(u) } });
    if (!r.ok) throw await failure(r);
    const l = ((await r.json()) as { items?: { snippet: { thumbnails?: Record<string, { url?: string }> } }[] }).items?.[0]?.snippet.thumbnails;
    return l?.medium?.url ?? l?.default?.url ?? null;
  },
  schedule: (u, videoId, at) => changeStatus(u, videoId, { privacyStatus: "private", ...(at ? { publishAt: at } : {}) }),
  open: (u, videoId) => changeStatus(u, videoId, { privacyStatus: "public" }),
  async upload(u) {
    if (!u.videoId) {
      let url = u.session;
      if (!url) {
        url = await openSession(u, "videos?part=snippet,status", (await fs.stat(u.file)).size, "video/mp4", {
          snippet: { title: clean(u.title), description: clean(u.description), tags: fitTags(u.tags), defaultLanguage: u.language, defaultAudioLanguage: u.language },
          status: { privacyStatus: u.at ? "private" : u.visibility, ...(u.at ? { publishAt: u.at } : {}), selfDeclaredMadeForKids: u.kids, containsSyntheticMedia: u.ai },
        });
        u.saveSession(url);
      }
      let v: { id: string; status?: { privacyStatus?: Visibility } };
      try { v = await sendBytes(u, url, u.file, "video/mp4", (n) => u.notify(`Uploading: ${n}%`)) as typeof v; }
      catch (e) { if (e instanceof Expired) u.saveSession(null); throw e; }
      u.videoId = v.id; u.saveVideo(v.id, `https://www.youtube.com/watch?v=${encodeURIComponent(v.id)}`, u.at ? u.visibility : v.status?.privacyStatus ?? u.visibility);
    }
    u.notify("Sending the captions");
    try {
      const url = await openSession(u, "captions?part=snippet", (await fs.stat(u.captions)).size, "application/octet-stream", { snippet: { videoId: u.videoId, language: u.language, name: "" } });
      await sendBytes(u, url, u.captions, "application/octet-stream", () => {});
    } catch (e) {
      // 409: a previous try already delivered them.
      if (!/\(409\)/.test((e as Error).message)) throw new Error(`The video is on YouTube, but the captions weren't sent. ${(e as Error).message}`);
    }
  },
};
