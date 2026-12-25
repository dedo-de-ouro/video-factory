// TikTok and Instagram through Buffer, which already has their permission to post. Rules checked in December 2026: developers.buffer.com
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { parseEnv } from "node:util";
import { ROOT } from "../core/config.ts";
import { UsageError } from "../core/types.ts";
import { Full, type Outside, type Publisher, type Upload } from "./types.ts";

/** BUFFER_API_ORIGIN points to a simulated server in the tests. */
const server = (host: string) => process.env.BUFFER_API_ORIGIN || `https://${host}`;
/** One request carries up to 100 MB. A bigger file goes in parts. */
const PART = 48 * 1024 * 1024;
const ready = () => (process.env.BUFFER_API_KEY ? null : "BUFFER_API_KEY is missing from the .env file");
const key = () => { const m = ready(); if (m) throw new UsageError(m); return `Bearer ${process.env.BUFFER_API_KEY}`; };
/** The person has just pasted the key: it is read again, without opening the factory again. */
export function readKey() {
  const file = path.join(ROOT, ".env"), found = !process.env.BUFFER_API_ORIGIN && fs.existsSync(file) && parseEnv(fs.readFileSync(file, "utf8")).BUFFER_API_KEY;
  if (found) process.env.BUFFER_API_KEY = found.trim();
}
const REFUSED = "Buffer didn't accept the key. Create another one there and paste it in the .env file.";
const BUSY = "Buffer's limit of requests was reached. Try again later.";

interface Answer { __typename?: string; message?: string; post?: { id: string } }
async function ask<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const r = await fetch(server("api.buffer.com"), { method: "POST", redirect: "error", signal: AbortSignal.timeout(60_000), headers: { Authorization: key(), "Content-Type": "application/json" }, body: JSON.stringify({ query, variables }) });
  if (r.status === 401) throw new UsageError(REFUSED);
  if (r.status === 429) throw new UsageError(BUSY);
  const text = await r.text(); let j: { data?: T; errors?: { message: string; extensions?: { code?: string } }[] } = {};
  try { j = JSON.parse(text) as typeof j; } catch { /* not JSON */ }
  const e = j.errors?.[0], code = e?.extensions?.code;
  if (code === "UNAUTHORIZED") throw new UsageError(REFUSED);
  if (code === "RATE_LIMIT_EXCEEDED") throw new UsageError(BUSY);
  if (code === "NOT_FOUND") throw new Gone();
  if (e && r.status < 500) throw new UsageError(`Buffer refused it: ${e.message.slice(0, 300)}`);
  if (!r.ok || !j.data) throw new Error(`Buffer is unavailable (${r.status}).`);
  return j.data;
}
class Gone extends Error {}
function check(a: Answer): string {
  if (a.post) return a.post.id;
  if (a.__typename === "LimitReachedError") throw new Full(a.message ?? "Buffer is full.");
  if (a.__typename === "NotFoundError") throw new Gone();
  throw new UsageError(`Buffer refused it: ${(a.message ?? "no reason given").slice(0, 300)}`);
}
const RESULT = "{ __typename ... on PostActionSuccess { post { id } } ... on MutationError { message } }";

/** The TikTok and Instagram accounts connected in Buffer. */
export async function bufferAccounts(): Promise<Outside[]> {
  const { account } = await ask<{ account: { organizations: { id: string; limits: { scheduledPosts: number } }[] } }>("query { account { organizations { id limits { scheduledPosts } } } }"), out: Outside[] = [];
  for (const o of account.organizations) {
    const { channels } = await ask<{ channels: { id: string; name: string; displayName: string | null; avatar: string | null; service: string; type: string; isDisconnected: boolean; isLocked: boolean; isQueuePaused: boolean }[] }>("query($o: OrganizationId!) { channels(input: { organizationId: $o }) { id name displayName avatar service type isDisconnected isLocked isQueuePaused } }", { o: o.id });
    for (const c of channels) if (c.service === "tiktok" || c.service === "instagram") out.push({
      id: c.id, platform: c.service, name: c.displayName || c.name, organization: o.id, limit: o.limits.scheduledPosts, photo: c.avatar || null,
      problem: c.isLocked || c.isDisconnected ? "Connect this account again in Buffer." : c.isQueuePaused ? "The posts of this account are paused in Buffer." : c.service === "instagram" && c.type === "profile" ? "Change this Instagram to a professional account and connect it again in Buffer." : null,
    });
  }
  return out;
}

const b64 = (t: string) => Buffer.from(t).toString("base64");
/** Sends the file and returns its id in Buffer. */
async function sendFile(u: Upload): Promise<string> {
  const total = (await fsp.stat(u.file)).size, base = `${server("uploads.buffer.com")}/uploads`, one = total <= 2 * PART;
  const common = { Authorization: key(), "Tus-Resumable": "1.0.0" }, bytes = { ...common, "Content-Type": "application/offset+octet-stream" }, about = { "Upload-Length": String(total), "Upload-Metadata": `filename ${b64("video.mp4")},organizationId ${b64(u.token.organization!)}` };
  const send = async (url: string, method: string, headers: Record<string, string>, body?: Uint8Array<ArrayBuffer>) => {
    const r = await fetch(url, { method, redirect: "error", signal: AbortSignal.timeout(900_000), headers, body });
    if (r.ok) return r;
    const t = await r.text(); let reason = t; try { reason = (JSON.parse(t) as { error?: string; message?: string }).error ?? t; } catch { /* plain text */ }
    if (r.status === 429) throw new UsageError(BUSY);
    if (r.status === 401) throw new UsageError(REFUSED);
    if (r.status === 403) throw new UsageError("This Buffer key can't send files. Create another one there with permission to write assets.");
    throw r.status >= 500 ? new Error(`Buffer is unavailable (${r.status}).`) : new UsageError(`Buffer refused the file (${r.status}): ${reason.slice(0, 300)}`);
  };
  let last: Response;
  const file = await fsp.open(u.file);
  try {
    const read = async (at: number, size: number) => { const b = new Uint8Array(size); await file.read(b, 0, size, at); return b; };
    if (one) last = await send(base, "POST", { ...bytes, ...about }, await read(0, total));
    else {
      last = await send(base, "POST", { ...common, ...about });
      const url = new URL(last.headers.get("location") ?? "about:blank", base);
      // The key may only go to Buffer.
      if (url.origin !== new URL(base).origin) throw new Error("Buffer pointed to an unexpected address.");
      for (let at = 0; at < total; at += PART) { last = await send(url.href, "PATCH", { ...bytes, "Upload-Offset": String(at) }, await read(at, Math.min(PART, total - at))); u.notify(`Uploading: ${Math.floor(Math.min(at + PART, total) / total * 100)}%`); }
    }
  } finally { await file.close(); }
  const { id } = await last.json() as { id?: string };
  if (!id) throw new Error("Buffer didn't confirm the file.");
  return id;
}

/** asked: when the post was asked for. Without an answer, it may exist there, so it is looked for before asking again. */
interface Session { asset: string; asked?: string }
/** The networks accept 2,200 characters, and Instagram counts each new line twice. */
function caption(title: string, description: string) {
  const size = (t: string) => t.length + (t.match(/\n/g)?.length ?? 0), all = `${title}\n\n${description}`;
  let t = size(all) <= 2200 ? all : description;
  while (size(t) > 2200) t = t.slice(0, 2200 - (size(t) - t.length)).trimEnd().slice(0, -1);
  return t;
}

const through = (platform: "tiktok" | "instagram"): Publisher => ({
  ready, outside: bufferAccounts, onlyPublic: true,
  async upload(u) {
    const text = caption(u.title, u.description);
    let s = u.session ? JSON.parse(u.session) as Session : null;
    if (!s) { u.notify("Uploading"); s = { asset: await sendFile(u) }; u.saveSession(JSON.stringify(s)); }
    let id: string | undefined;
    if (s.asked) {
      const { posts } = await ask<{ posts: { edges: { node: { id: string; text: string } }[] } }>("query($o: OrganizationId!, $c: ChannelId!, $from: DateTime!) { posts(first: 50, input: { organizationId: $o, filter: { channelIds: [$c], createdAt: { start: $from } } }) { edges { node { id text } } } }", { o: u.token.organization, c: u.token.account, from: s.asked });
      id = posts.edges.find((e) => e.node.text.trim() === text.trim())?.node.id;
    }
    if (!id) {
      u.saveSession(JSON.stringify({ asset: s.asset, asked: new Date(Date.now() - 60_000).toISOString() }));
      // TikTok requires the label for realistic AI content, and the voice always is.
      const metadata = platform === "tiktok" ? { tiktok: { isAiGenerated: true } } : { instagram: { type: "reel", shouldShareToFeed: true, isAiGenerated: u.ai } };
      try {
        const { createPost } = await ask<{ createPost: Answer }>(`mutation($i: CreatePostInput!) { createPost(input: $i) ${RESULT} }`, { i: { text, channelId: u.token.account, schedulingType: "automatic", assets: [{ video: { id: s.asset } }], metadata, ...(u.at ? { mode: "customScheduled", dueAt: u.at } : { mode: "shareNow" }) } });
        id = check(createPost);
      } catch (e) { if (e instanceof UsageError) u.saveSession(JSON.stringify({ asset: s.asset })); throw e; }
    }
    u.saveVideo(id, null, "public");
  },
  async schedule(_u, id, at) {
    try {
      if (at) { const { editPost } = await ask<{ editPost: Answer }>(`mutation($i: EditPostInput!) { editPost(input: $i) ${RESULT} }`, { i: { id, mode: "customScheduled", dueAt: at } }); check(editPost); return true; }
      const { deletePost } = await ask<{ deletePost: Answer & { id?: string } }>("mutation($id: PostId!) { deletePost(input: { id: $id }) { __typename ... on DeletePostSuccess { id } ... on MutationError { message } } }", { id });
      if (!deletePost.id) check(deletePost);
      return false;
    } catch (e) { if (e instanceof Gone) return false; throw e; }
  },
  async look(id) {
    try {
      const { post } = await ask<{ post: { status: string; externalLink: string | null; error: { message: string } | null } | null }>("query($id: PostId!) { post(input: { id: $id }) { status externalLink error { message } } }", { id });
      if (!post) return { state: "gone" };
      return post.status === "sent" ? { state: "sent", url: /^https:\/\//.test(post.externalLink ?? "") ? post.externalLink : null } : post.status === "error" ? { state: "error", detail: post.error?.message ?? "Buffer couldn't post it." } : { state: "waiting" };
    } catch (e) { if (e instanceof Gone) return { state: "gone" }; throw e; }
  },
});
export const tiktok = through("tiktok"), instagram = through("instagram");
