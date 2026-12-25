// Publishing against a simulated YouTube: nothing leaves this computer.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
const data = fs.mkdtempSync(path.join(os.tmpdir(), "factory-publish-"));
// Without a Buffer key, whatever the .env file of this computer has.
Object.assign(process.env, { BUFFER_API_KEY: "", BUFFER_API_ORIGIN: "http://127.0.0.1:9", FACTORY_DATA: data, YOUTUBE_CLIENT_ID: "id-test", YOUTUBE_CLIENT_SECRET: "secret-test" });
const SCOPE = "https://www.googleapis.com/auth/youtube.force-ssl", MB = 1024 * 1024;

interface Sent { route: string; auth: string; body: Record<string, any> }
const yt = { sent: [] as Sent[], bytes: 0, total: 0, videos: 0, challenge: "", scope: SCOPE, grants: [] as string[], fail: [] as number[], captions: 200, kept: "", revoked: false, open: false, gone: false, updated: null as { id: string; status: Record<string, unknown> } | null };
const fake = http.createServer(async (req, res) => {
  const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer);
  const body = Buffer.concat(chunks), url = new URL(req.url!, "http://x"), json = (code: number, j: unknown, h = {}) => { res.writeHead(code, { "Content-Type": "application/json", ...h }); res.end(JSON.stringify(j)); };
  if (url.pathname === "/token") {
    const f = new URLSearchParams(body.toString()); yt.grants.push(f.get("grant_type")!);
    if (yt.revoked) return json(400, { error: "invalid_grant" });
    if (f.get("code") && crypto.createHash("sha256").update(f.get("code_verifier")!).digest("base64url") !== yt.challenge) return json(400, { error: "invalid_request" });
    return json(200, { access_token: `access-${yt.grants.length}`, expires_in: 3600, scope: yt.scope, ...(f.get("code") ? { refresh_token: "refresh-secret" } : {}) });
  }
  if (url.pathname === "/youtube/v3/videos") { if (req.method === "PUT") yt.updated = JSON.parse(body.toString()); return json(200, { items: yt.gone ? [] : [{ status: { embeddable: true, uploadStatus: "processed", privacyStatus: yt.open ? "public" : "private" } }] }); }
  if (url.pathname === "/youtube/v3/channels") return json(200, { items: [{ snippet: { title: "My Channel" } }] });
  if (req.method === "POST") {
    const kind = url.pathname.split("/").at(-1)!; yt.sent.push({ route: kind, auth: req.headers.authorization!, body: JSON.parse(body.toString()) });
    if (kind === "captions" && yt.captions !== 200) return json(yt.captions, { error: { message: "no" } });
    yt.total = Number(req.headers["x-upload-content-length"]); if (kind === "videos") yt.bytes = 0;
    return json(200, {}, { Location: `http://127.0.0.1:${(fake.address() as AddressInfo).port}/session/${kind}` });
  }
  if (url.pathname === "/session/captions") return json(200, { id: "c" });
  const range = /^bytes (\d+)-(\d+)\//.exec(req.headers["content-range"]!), code = range && yt.fail.shift();
  if (code) { if (code === 503) yt.bytes += MB; return json(code, {}); }
  if (range) { assert.equal(Number(range[1]), yt.bytes, "continues exactly where it stopped"); yt.bytes += body.length; }
  if (yt.bytes === yt.total) { if (range) yt.videos++; return json(200, { id: "abc", status: { privacyStatus: yt.kept || yt.sent.findLast((s) => s.route === "videos")!.body.status.privacyStatus } }); }
  res.writeHead(308, yt.bytes ? { Range: `bytes=0-${yt.bytes - 1}` } : {}); res.end();
});

const f = await import("../../core/factory.ts"), { run, all, closeDatabase } = await import("../../core/database.ts"), { videoFolder } = await import("../../core/config.ts"), { listAccounts, accountSettings, markPosted, startConnection, finishConnection, publishAutomatically } = await import("../../core/publish.ts"), { fitTags } = await import("../../platforms/youtube.ts"), { createApi } = await import("../../api/server.ts");
const { freeSlot, setRhythm, setSlot, slotOf } = await import("../../core/calendar.ts");
const api = createApi(); let base = "";
before(async () => { await new Promise<void>((ok) => fake.listen(0, "127.0.0.1", ok)); process.env.YOUTUBE_API_ORIGIN = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`; await new Promise<void>((ok) => api.listen(0, "127.0.0.1", ok)); base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`; });
after(() => { fake.close(); api.close(); closeDatabase(); fs.rmSync(data, { recursive: true, force: true }); });
beforeEach(() => { run("DELETE FROM accounts"); Object.assign(yt, { sent: [], bytes: 0, videos: 0, scope: SCOPE, grants: [], fail: [], captions: 200, kept: "", revoked: false }); });

function finished(origin = "code") {
  const id = f.create({ channel: "curiosities", topic: "Topic test", languages: ["en-US"], platforms: ["youtube", "tiktok"] }), d = path.join(videoFolder(id), "publish/youtube/en-US");
  run("UPDATE steps SET state='done' WHERE video=?", id); fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(videoFolder(id), "script.en-US.json"), JSON.stringify({ tags: ["ice", "ice", "a<b"], scenes: [{ origin }] }));
  fs.writeFileSync(path.join(d, "video.mp4"), Buffer.alloc(17 * MB, 7)); fs.writeFileSync(path.join(d, "captions.srt"), "1"); fs.writeFileSync(path.join(d, "title.txt"), "Why <ice> floats"); fs.writeFileSync(path.join(d, "description.txt"), "Text");
  return id;
}
async function connect(kids: boolean | null = false, auto: string | null = null) {
  const url = new URL(startConnection("curiosities", "youtube", "en-US", base)); yt.challenge = url.searchParams.get("code_challenge")!;
  const r = await finishConnection(url.searchParams.get("state")!, "code"); if (kids !== null) accountSettings("curiosities", "youtube", "en-US", kids, auto); return r;
}
const post = async (id: string) => (await f.getVideo(id)).posts[0];

test("connection: works once, checks the state and never shows the tokens", async () => {
  const r = await fetch(`${base}/api/accounts/curiosities/connect`, { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"platform":"youtube","language":"en-US"}' }), url = new URL((await r.json() as { url: string }).url);
  yt.challenge = url.searchParams.get("code_challenge")!; assert.equal(url.searchParams.get("redirect_uri"), base);
  const back = `${base}/?state=${url.searchParams.get("state")}&code=x`;
  assert.equal((await fetch(`${base}/?state=invented&code=x`, { redirect: "manual" })).headers.get("location"), "/#channels");
  assert.equal((await fetch(back, { redirect: "manual" })).headers.get("location"), "/#accounts/curiosities");
  assert.equal((await fetch(back, { redirect: "manual" })).headers.get("location"), "/#channels");
  const text = await (await fetch(`${base}/api/accounts/curiosities`)).text();
  assert.match(text, /My Channel/); assert.doesNotMatch(text + await (await fetch(`${base}/api/options`)).text(), /access-|refresh-secret|secret-test/);
});
test("connection: without the YouTube permission nothing is saved", async () => {
  yt.scope = "openid"; assert.match((await connect(null)).problem!, /wasn't allowed/);
  assert.equal(listAccounts("curiosities").platforms[0].accounts.find((a) => a.language === "en-US")?.name ?? null, null);
});
test("publishing: requires approval, an account, the audience and who can watch", async () => {
  const id = finished();
  assert.throws(() => f.publish(id, "youtube", "en-US", { visibility: "private" }), /Connect the YouTube account/);
  await connect(null); assert.throws(() => f.publish(id, "youtube", "en-US", { visibility: "private" }), /made for kids/);
  accountSettings("curiosities", "youtube", "en-US", false, null);
  assert.throws(() => f.publish(id, "youtube", "en-US", {}), /who can watch/); assert.throws(() => f.publish(id, "tiktok", "en-US", { visibility: "private" }), /BUFFER_API_KEY is missing/);
  run("UPDATE steps SET state='waiting' WHERE video=? AND step='score'", id); assert.throws(() => f.publish(id, "youtube", "en-US", { visibility: "private" }), /approve the video/);
  assert.equal(yt.sent.length, 0);
});
test("publishing: resumes after a failure, sends the captions and doesn't repeat", async () => {
  await connect(true); const id = finished("image"); yt.fail = [503];
  await f.publish(id, "youtube", "en-US", { visibility: "unlisted" });
  const x = await post(id); assert.deepEqual([x.state, x.visibility, x.url], ["done", "unlisted", "https://www.youtube.com/watch?v=abc"]);
  assert.deepEqual(yt.sent.map((s) => s.route), ["videos", "captions"]); assert.equal(yt.videos, 1);
  const b = yt.sent[0].body; assert.deepEqual(b.status, { privacyStatus: "unlisted", selfDeclaredMadeForKids: true, containsSyntheticMedia: true }); assert.equal(b.snippet.title, "Why ice floats"); assert.deepEqual(b.snippet.tags, ["ice", "ab"]);
  assert.throws(() => f.publish(id, "youtube", "en-US", { visibility: "public" }), /already on YouTube/);
});
test("publishing: a refusal keeps the upload, and trying again continues it", async () => {
  await connect(); const id = finished(); yt.fail = [403];
  await assert.rejects(f.publish(id, "youtube", "en-US", { visibility: "private" }), /403/);
  let x = await post(id); assert.equal(x.state, "error"); assert.equal(x.started, true);
  yt.captions = 500; await assert.rejects(f.publish(id, "youtube", "en-US", {}), /captions weren't sent/);
  x = await post(id); assert.ok(x.url); yt.captions = 200;
  await f.publish(id, "youtube", "en-US", {}); assert.equal((await post(id)).state, "done");
  assert.equal(yt.videos, 1); assert.equal(yt.sent.filter((s) => s.route === "videos").length, 1);
});
test("publishing: renews the access, warns when it was removed and shows the visibility YouTube kept", async () => {
  await connect(); const id = finished(), expire = () => run("UPDATE accounts SET token=json_set(token, '$.expires', 0)");
  expire(); yt.revoked = true; await assert.rejects(f.publish(id, "youtube", "en-US", { visibility: "public" }), /Connect the account again/);
  yt.revoked = false; yt.kept = "private"; await f.publish(id, "youtube", "en-US", { visibility: "public" });
  assert.equal(yt.grants.at(-1), "refresh_token"); assert.equal((await post(id)).visibility, "private");
  assert.equal(JSON.parse(all<{ token: string }>("SELECT token FROM accounts")[0].token).refresh, "refresh-secret");
});
test("automatic: only publishes where it was turned on, and only once", async () => {
  await connect(false, null); const id = finished(), p = f.readRequest(id);
  await publishAutomatically(id, p, () => {}); assert.equal(yt.videos, 0);
  accountSettings("curiosities", "youtube", "en-US", false, "public"); await publishAutomatically(id, p, () => {}); await publishAutomatically(id, p, () => {});
  assert.equal(yt.videos, 1); assert.equal((await post(id)).visibility, "public");
});
test("automatic: goes from approval to YouTube, and a redo only sends again what nobody could see", async () => {
  await connect(false, "private"); const id = finished();
  run("UPDATE steps SET state='pending' WHERE video=? AND step='files'", id); // the files step needs the rendered videos
  const d = videoFolder(id); for (const x of ["16x9", "9x16"]) { fs.mkdirSync(path.join(d, "final"), { recursive: true }); fs.writeFileSync(path.join(d, "final", `en-US-${x}.mp4`), "video"); }
  fs.mkdirSync(path.join(d, "voice/en-US"), { recursive: true }); fs.writeFileSync(path.join(d, "voice/en-US/captions.srt"), "1");
  fs.writeFileSync(path.join(d, "script.en-US.json"), JSON.stringify({ title: "T", description: "D", tags: [], sources: [], scenes: [] }));
  await f.advance(id); assert.equal(yt.videos, 1); assert.equal((await post(id)).state, "done");
  f.redo(id, "files"); await f.advance(id); assert.equal(yt.videos, 2, "the private one was the old version");
  run("UPDATE posts SET visibility='public' WHERE video=?", id); f.redo(id, "files"); await f.advance(id); assert.equal(yt.videos, 2);
});
test("calendar: one video a day, private on YouTube until its date", async () => {
  await connect(false, "private"); const add = finished;
  assert.throws(() => setRhythm("curiosities", { days: [] }), /day of the week/); assert.throws(() => setRhythm("curiosities", { times: ["25:00"] }), /18:00/); assert.throws(() => setRhythm("nobody", { on: true }));
  setRhythm("curiosities", { on: true, days: [1, 3], times: ["09:30"], ahead: 0 });
  try {
    // Wednesday, 23 December 2026, at 10:00: today's time is gone, so it starts on Monday.
    const clock = new Date(2026, 11, 23, 10).getTime(), first = freeSlot("curiosities", clock); assert.equal(first, new Date(2026, 11, 28, 9, 30).toISOString());
    const other = add(); setSlot(other, new Date(2026, 11, 28, 20).toISOString()); assert.equal(freeSlot("curiosities", clock), new Date(2026, 11, 30, 9, 30).toISOString(), "a day that is taken is skipped, whatever the time");
    f.discard(other, true); assert.equal(freeSlot("curiosities", clock), first); f.discard(other, false);

    const id = add(); await (await f.schedule(id, undefined)).sending; const slot = slotOf(id)!, x = await post(id); assert.ok(Date.parse(slot) > Date.now()); assert.ok([1, 3].includes(new Date(slot).getDay()));
    assert.deepEqual([x.state, x.visibility, x.at], ["done", "public", slot]); const s = yt.sent.find((v) => v.route === "videos")!.body.status; assert.deepEqual([s.privacyStatus, s.publishAt], ["private", slot]);
    assert.throws(() => f.redo(id, "files"), /calendar/); assert.throws(() => f.discard(id, true), /calendar/);

    const later = new Date(Date.parse(slot) + 86_400_000).toISOString(); await f.schedule(id, later); assert.deepEqual(yt.updated, { id: "abc", status: { embeddable: true, privacyStatus: "private", publishAt: later } }); assert.equal((await post(id)).at, later);
    yt.open = true; await assert.rejects(f.schedule(id, slot), /already open/); assert.equal(slotOf(id), later, "a refusal changes nothing"); yt.open = false;
    await assert.rejects(f.schedule(id, "2020-01-01T00:00:00Z"), /from now on/);
    const lost = add(); await (await f.schedule(lost, undefined)).sending; const sent = yt.videos; yt.gone = true; await (await f.schedule(lost, later)).sending; yt.gone = false; assert.equal(yt.videos, sent + 1, "deleted there by the person: sent again"); assert.equal((await post(lost)).at, later);
    const late = add(); setSlot(late, "2020-01-01T00:00:00Z"); run("UPDATE steps SET state='pending' WHERE video=? AND step='files'", late); const dir = videoFolder(late);
    for (const [n, t] of [["final/en-US-16x9.mp4", "v"], ["final/en-US-9x16.mp4", "v"], ["voice/en-US/captions.srt", "1"], ["script.en-US.json", JSON.stringify({ title: "T", description: "D", tags: [], sources: [], scenes: [] })]]) { fs.mkdirSync(path.dirname(path.join(dir, n)), { recursive: true }); fs.writeFileSync(path.join(dir, n), t); }
    await f.advance(late); assert.ok(Date.parse(slotOf(late)!) > Date.now(), "a date that went by gives a new one"); assert.equal((await post(late)).at, slotOf(late));
    await f.schedule(id, null); assert.equal(yt.updated!.status.publishAt, undefined); assert.deepEqual([slotOf(id), (await post(id)).visibility, (await post(id)).at], [null, "private", null]); f.redo(id, "files");
  } finally { setRhythm("curiosities", { on: false }); }
});
test("all at once: what waits on YouTube for its date opens now, without going up twice", async () => {
  await connect(false); const id = finished(), slot = new Date(Date.now() + 5 * 86_400_000).toISOString(), one = [{ platform: "youtube", language: "en-US" }];
  setSlot(id, slot); await f.publish(id, "youtube", "en-US", { visibility: "public", at: slot }); assert.equal((await post(id)).at, slot); assert.equal(yt.videos, 1);
  assert.throws(() => f.publishAll(id, [], "public"), /at least one platform/); assert.throws(() => f.publishAll(id, one, "everyone"), /who can watch/); assert.throws(() => f.publishAll(id, one, "private"), /already on YouTube/);
  await f.publishAll(id, one, "public"); const x = await post(id);
  assert.deepEqual([x.state, x.visibility, x.at], ["done", "public", null]); assert.equal(yt.videos, 1); assert.deepEqual(yt.updated, { id: "abc", status: { embeddable: true, privacyStatus: "public" } });
  assert.throws(() => f.publishAll(id, one, "public"), /already on YouTube/);
});
test("today: lists what is posted by hand until the person says it was", async () => {
  const { agenda } = await import("../../core/today.ts"); run("UPDATE videos SET archived=1"); const id = finished(), see = () => agenda().items.find((v) => v.id === id);
  assert.deepEqual(see()!.posts.map((x) => [x.platform, x.way, x.done]), [["youtube", "hand", false], ["tiktok", "hand", false]]);
  await connect(false, "public"); assert.equal(see()!.posts[0].way, "auto");
  const p = f.readRequest(id); assert.throws(() => markPosted(id, p, "instagram", "en-US", true), /wasn't made/);
  markPosted(id, p, "tiktok", "en-US", true); assert.throws(() => markPosted(id, p, "tiktok", "en-US", true), /already on TikTok/); assert.equal(see()!.posts[1].done, true);
  await f.publish(id, "youtube", "en-US", { visibility: "public" }); assert.equal(see(), undefined, "nothing left to do");
  markPosted(id, p, "tiktok", "en-US", false); assert.equal(see()!.posts[1].done, false);
  f.discard(id, true); assert.equal(see(), undefined); assert.throws(() => f.approve(id), /discarded/); assert.ok(f.listVideos(true).some((v) => v.id === id)); f.discard(id, false); assert.ok(see());
});
test("shorts: a portrait video fits it, uses the YouTube account and never publishes by being added", async () => {
  await connect(false, "public"); const id = f.create({ channel: "curiosities", topic: "Portrait test", languages: ["en-US"], platforms: ["tiktok"] }), d = videoFolder(id), save = (n: string, t: string) => { fs.mkdirSync(path.dirname(path.join(d, n)), { recursive: true }); fs.writeFileSync(path.join(d, n), t); };
  save("final/en-US-9x16.mp4", "portrait"); save("voice/en-US/captions.srt", "1"); save("script.en-US.json", JSON.stringify({ title: "T", description: "D", tags: [], sources: [], scenes: [] }));
  assert.throws(() => f.addPlatform(id, "shorts"), /approve the video/); run("UPDATE steps SET state='done' WHERE video=?", id);
  assert.deepEqual((await f.getVideo(id)).fits, ["shorts", "instagram"]); assert.throws(() => f.addPlatform(id, "youtube"), /doesn't fit/); assert.throws(() => f.addPlatform(id, "tiktok"), /doesn't fit/);
  const r = await fetch(`${base}/api/videos/${id}/platforms`, { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"platform":"shorts"}' }); assert.equal(r.status, 200);
  const v = await f.getVideo(id); assert.deepEqual([v.request.platforms, v.status, v.fits, yt.videos], [["tiktok", "shorts"], "ready", ["instagram"], 0]);
  assert.equal(fs.readFileSync(path.join(d, "publish/shorts/en-US/video.mp4"), "utf8"), "portrait"); assert.equal(v.posts[0].account, "My Channel");
  await f.publish(id, "shorts", "en-US", { visibility: "private" }); assert.equal(yt.videos, 1); assert.equal((await post(id)).state, "done");
});
test("tags: stay within the YouTube limit", () => { assert.ok(fitTags(Array.from({ length: 60 }, (_, i) => `word number ${i}`)).join(",").length <= 500); });
