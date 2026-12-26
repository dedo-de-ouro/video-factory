// The plan of a channel and the posts through Buffer, against a simulated Buffer: nothing leaves this computer.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
const data = fs.mkdtempSync(path.join(os.tmpdir(), "factory-plan-")), KEY = "key-secret";
Object.assign(process.env, { FACTORY_DATA: data, BUFFER_API_KEY: KEY });

interface Post { id: string; text: string; channelId: string; dueAt?: string; mode: string; status: string; externalLink: string | null; error: { message: string } | null; input: Record<string, any> }
const bf = { posts: [] as Post[], files: [] as Buffer[], limit: 10, refuse: null as null | { __typename: string; message: string }, lose: false, code: "", type: "business", parts: 0 };
const fake = http.createServer(async (req, res) => {
  const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer);
  const body = Buffer.concat(chunks), json = (code: number, j: unknown, h = {}) => { res.writeHead(code, { "Content-Type": "application/json", ...h }); res.end(JSON.stringify(j)); };
  if (req.headers.authorization !== `Bearer ${KEY}`) return json(401, {});
  if (req.url === "/uploads") {
    const about = Object.fromEntries(String(req.headers["upload-metadata"]).split(",").map((x) => x.split(" ")).map(([k, v]) => [k, Buffer.from(v, "base64").toString()])); assert.deepEqual(about, { filename: "video.mp4", organizationId: "org" });
    if (!body.length) { bf.files.push(Buffer.alloc(0)); return json(201, {}, { Location: "/uploads/big" }); }
    assert.equal(Number(req.headers["upload-length"]), body.length); bf.files.push(body); return json(201, { id: `asset${bf.files.length}`, status: "ready" });
  }
  if (req.url === "/uploads/big") { assert.equal(Number(req.headers["upload-offset"]), bf.parts); bf.parts += body.length; if (bf.parts < 97 * 1024 * 1024) { res.writeHead(204); return res.end(); } return json(200, { id: "asset-big" }); }
  const { query, variables: v } = JSON.parse(body.toString()) as { query: string; variables: Record<string, any> };
  if (bf.code) return json(200, { data: null, errors: [{ message: "no", extensions: { code: bf.code } }] });
  if (query.includes("organizations")) return json(200, { data: { account: { organizations: [{ id: "org", limits: { scheduledPosts: bf.limit } }] } } });
  if (query.includes("channels(")) return json(200, { data: { channels: [["tk", "tiktok", "account"], ["ig", "instagram", bf.type], ["x", "twitter", "profile"]].map(([id, service, type]) => ({ id, name: `@${id}`, displayName: null, service, type, isDisconnected: false, isLocked: false, isQueuePaused: false })) } });
  if (query.includes("createPost")) {
    if (bf.refuse) return json(200, { data: { createPost: bf.refuse } });
    const i = v.i, p: Post = { id: `p${bf.posts.length + 1}`, text: i.text, channelId: i.channelId, dueAt: i.dueAt, mode: i.mode, status: "scheduled", externalLink: null, error: null, input: i }; bf.posts.push(p);
    if (bf.lose) { bf.lose = false; return res.destroy(); }
    return json(200, { data: { createPost: { __typename: "PostActionSuccess", post: { id: p.id } } } });
  }
  if (query.includes("editPost")) { const p = bf.posts.find((x) => x.id === v.i.id); if (p) p.dueAt = v.i.dueAt; return json(200, { data: { editPost: p ? { __typename: "PostActionSuccess", post: { id: p.id } } : { __typename: "NotFoundError", message: "gone" } } }); }
  if (query.includes("deletePost")) { bf.posts = bf.posts.filter((x) => x.id !== v.id); return json(200, { data: { deletePost: { __typename: "DeletePostSuccess", id: v.id } } }); }
  if (query.includes("posts(")) return json(200, { data: { posts: { edges: bf.posts.filter((p) => p.channelId === v.c).map((node) => ({ node })) } } });
  const p = bf.posts.find((x) => x.id === v.id); return p ? json(200, { data: { post: p } }) : json(200, { data: null, errors: [{ message: "x", extensions: { code: "NOT_FOUND" } }] });
});

const f = await import("../../core/factory.ts"), { run, all, one, closeDatabase } = await import("../../core/database.ts"), { videoFolder } = await import("../../core/config.ts"), pub = await import("../../core/publish.ts"), plan = await import("../../core/plan.ts"), { freeSlots, rhythmOf, setRhythm, setSlot, slotOf } = await import("../../core/calendar.ts"), { createApi } = await import("../../api/server.ts"), { agenda } = await import("../../core/today.ts");
const C = "curiosities"; let base = ""; const api = createApi();
before(async () => { await new Promise<void>((ok) => fake.listen(0, "127.0.0.1", ok)); process.env.BUFFER_API_ORIGIN = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`; await new Promise<void>((ok) => api.listen(0, "127.0.0.1", ok)); base = `http://127.0.0.1:${(api.address() as AddressInfo).port}/api`; });
after(() => { fake.close(); api.close(); closeDatabase(); fs.rmSync(data, { recursive: true, force: true }); });
beforeEach(() => { run("DELETE FROM accounts"); run("DELETE FROM posts"); run("DELETE FROM settings"); run("UPDATE videos SET archived=1, slot=NULL"); Object.assign(bf, { posts: [], files: [], limit: 10, refuse: null, lose: false, code: "", type: "business", parts: 0 }); });

let n = 0;
function add(state: "ready" | "later" | "waiting" | "error" = "ready", series: string | null = null, platforms = ["tiktok", "instagram"], size = 9) {
  const id = f.create({ channel: C, topic: `Topic ${++n}`, languages: ["en-US"], platforms });
  run("UPDATE videos SET held=1, series=?, created=? WHERE id=?", series, new Date(1e12 + n * 1000).toISOString(), id); run("UPDATE steps SET state='done' WHERE video=? AND step IN ('script','translation','voice')", id);
  if (state === "ready") run("UPDATE steps SET state='done' WHERE video=?", id);
  if (state === "waiting" || state === "error") { run("UPDATE steps SET state=? WHERE video=? AND step='scenes'", state, id); run("UPDATE videos SET place=? WHERE id=?", n, id); }
  fs.writeFileSync(path.join(videoFolder(id), "script.en-US.json"), JSON.stringify({ title: `Topic ${n}`, tags: [], scenes: [{ origin: "code" }] }));
  for (const d of platforms) { const x = path.join(videoFolder(id), "publish", d, "en-US"); fs.mkdirSync(x, { recursive: true }); fs.writeFileSync(path.join(x, "video.mp4"), Buffer.alloc(size, 7)); fs.writeFileSync(path.join(x, "captions.srt"), "1"); fs.writeFileSync(path.join(x, "title.txt"), `Topic ${n}`); fs.writeFileSync(path.join(x, "description.txt"), "About it #facts"); }
  return id;
}
const link = async () => { await pub.linkAccount(C, "tiktok", "en-US", "tk"); await pub.linkAccount(C, "instagram", "en-US", "ig"); };
const row = (id: string, platform = "tiktok") => one<Record<string, any>>("SELECT * FROM posts WHERE video=? AND platform=?", id, platform);
const send = (route: string, body: unknown) => fetch(`${base}/${route}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const sent: string[][] = [], queue = { remove: (x: unknown) => { for (const id of x as string[]) run("UPDATE videos SET place=NULL, queued=0, held=1 WHERE id=?", id); }, send: (x: unknown) => { sent.push(x as string[]); for (const id of x as string[]) run("UPDATE videos SET place=(SELECT MAX(COALESCE(place,0)) FROM videos)+1, queued=1 WHERE id=?", id); } }, pilot = () => plan.createPilot(queue, () => {});

test("subjects: take turns, and two of the same only meet when nothing else is left", () => {
  const l = (s: string) => [...s].map((series) => ({ series })), text = (x: { series: string | null }[]) => x.map((v) => v.series).join("");
  assert.equal(text(plan.mix(l("aaabbbccc"))), "abcabcabc"); assert.equal(text(plan.mix(l("aaabbb"), "a")), "bababa"); assert.equal(text(plan.mix(l("aaaab"))), "abaaa");
  const big = plan.mix([..."abcdefghij"].flatMap((s) => Array.from({ length: 20 }, (_, i) => ({ series: s, i })))); assert.equal(big.length, 200); assert.ok(big.every((v, i) => !i || v.series !== big[i - 1].series)); assert.ok([..."abc"].every((s) => { const own = big.filter((v) => v.series === s).map((v) => v.i); return own.every((x, i) => x === i); }), "each subject keeps its order");
});
test("plan: checks the choices and keeps what an older calendar had", () => {
  for (const [x, e] of [[{ times: [] }, /1 to 3/], [{ times: ["18:00", "18:00"] }, /own time/], [{ order: "x" }, /order/], [{ ahead: 5 }, /ahead/], [{ hello: 1 }, /accepts/]] as const) assert.throws(() => setRhythm(C, x), e);
  run("INSERT INTO settings VALUES (?,?)", `rhythm ${C}`, '{"on":true,"days":[1],"time":"09:30"}');
  assert.deepEqual(rhythmOf(C), { on: true, days: [1], times: ["09:30"], order: "mix", ahead: 0 }); add("later"); assert.deepEqual(plan.missingNow(C), [], "an old calendar doesn't start to make videos by itself");
  setRhythm(C, { times: ["18:00", "12:00"] }); const day = new Date(2026, 11, 28, 10).getTime(), g = freeSlots(C, day), h = (i: number, t: number) => new Date(2026, 11, 28 + i, t).toISOString();
  assert.deepEqual([g.next().value, g.next().value, g.next().value], [h(0, 12), h(0, 18), h(7, 12)]);
  const v = add(); setSlot(v, h(0, 18)); const k = freeSlots(C, day); assert.deepEqual([k.next().value, k.next().value], [h(0, 12), h(7, 12)]);
});
test("plan: makes only what is missing for the days it keeps ready, and stops when videos fail", async () => {
  const clock = new Date(2026, 11, 28, 10).getTime(), stock = Array.from({ length: 12 }, (_, i) => add("later", i < 6 ? "Rome" : "Egypt"));
  setRhythm(C, { on: true, ahead: 3 }); assert.deepEqual(plan.missingNow(C, clock), [stock[0], stock[6], stock[1]]);
  add("waiting"); assert.equal(plan.missingNow(C, clock).length, 2, "the ones being made and the ones that wait for the person count");
  const done = add(); setSlot(done, new Date(2026, 11, 28, 18).toISOString()); assert.equal(plan.missingNow(C, clock).length, 1);
  setRhythm(C, { order: "series", ahead: 7 }); assert.deepEqual(plan.missingNow(C, clock), stock.slice(0, 5));
  add("error"); add("error"); assert.equal(plan.missingNow(C, clock).length, 5); add("error"); assert.deepEqual(plan.missingNow(C, clock), []); assert.equal(plan.planOf(C).halted, true);
  setRhythm(C, { on: false }); assert.deepEqual(plan.missingNow(C, clock), []);
});
test("plan: every video gets a date in order, and two change places", async () => {
  const a = add("later", "Rome"), b = add("later", "Rome"), c = add("later", "Egypt"), ids = () => plan.planOf(C).items.map((v) => v.id);
  assert.deepEqual(ids(), [a, c, b]); const p = plan.planOf(C); assert.ok(p.items.every((v, i) => v.slot && (!i || v.slot > p.items[i - 1].slot!))); assert.equal(p.items[0].swap, c);
  const r = await send(`plan/${C}/swap`, { a, b: c }); assert.equal(r.status, 200); assert.deepEqual(ids(), [c, a, b]);
  const late = add("later", "Egypt"); assert.deepEqual(ids(), [c, a, b, late], "a new one goes after the order the person chose"); plan.changePlan(C, { order: "series" }); assert.deepEqual(ids(), [a, b, c, late]);
  const w = add("waiting"); assert.equal(ids()[0], w); await assert.rejects(plan.swap(C, w, a), /same kind/); assert.equal(plan.planOf(C).waiting, 1);
  const done = add(); assert.deepEqual(plan.planOf(C).undated.map((v) => v.id), [done], "a finished one only gets a date when the person says so");
});
test("Buffer: tests the key, lists the accounts and never shows the key", async () => {
  add("later"); const r = await send(`plan/${C}/test`, {}), text = await r.text(), j = JSON.parse(text); assert.equal(r.status, 200, text); assert.deepEqual(j.found.map((x: any) => x.id), ["tk", "ig"]); assert.doesNotMatch(text, /key-secret|"org"/);
  assert.equal((await send(`accounts/${C}/link`, { platform: "tiktok", language: "en-US", account: "ig" })).status, 400);
  assert.equal((await send(`accounts/${C}/link`, { platform: "tiktok", language: "en-US", account: "tk" })).status, 200); assert.equal(plan.planOf(C).outside.find((x) => x.platform === "tiktok")!.name, "@tk");
  assert.deepEqual(plan.planOf(C).outside.map((a) => a.platform).sort(), ["instagram", "tiktok"], "with one language and one account of each there is nothing to choose");
  bf.type = "profile"; await assert.rejects(pub.linkAccount(C, "instagram", "en-US", "ig"), /professional account/);
  bf.code = "UNAUTHORIZED"; await assert.rejects(pub.testOutside(C), /didn't accept the key/); assert.throws(() => pub.startConnection(C, "tiktok", "en-US", base), /Posts screen/);
  assert.deepEqual(pub.listAccounts(C).platforms.map((p) => p.platform), ["youtube"]);
});
test("Buffer: without an account, TikTok and Instagram stay in the person's hands", async () => {
  const id = add(); setRhythm(C, { on: true, ahead: 0 }); await (await f.schedule(id, undefined)).sending; assert.equal(bf.posts.length, 0); assert.deepEqual(agenda().items[0].posts.map((x) => x.way), ["hand", "hand"]);
  pub.markPosted(id, f.readRequest(id), "tiktok", "en-US", true); await link(); await pilot().tick(); assert.deepEqual(bf.posts.map((p) => p.channelId), ["ig"], "what the person already posted isn't sent again");
});
test("Buffer: a video with a date waits there, moves and comes back", async () => {
  await link(); setRhythm(C, { on: true, ahead: 0 }); const id = add(); await (await f.schedule(id, undefined)).sending; const slot = slotOf(id)!;
  assert.deepEqual(bf.posts.map((p) => [p.channelId, p.mode, p.dueAt, p.text]), [["tk", "customScheduled", slot, `Topic ${n}\n\nAbout it #facts`], ["ig", "customScheduled", slot, `Topic ${n}\n\nAbout it #facts`]]);
  assert.deepEqual(bf.posts.map((p) => p.input.metadata), [{ tiktok: { isAiGenerated: true } }, { instagram: { type: "reel", shouldShareToFeed: true, isAiGenerated: false } }]); assert.deepEqual(bf.posts[0].input.assets, [{ video: { id: "asset1" } }]); assert.equal(bf.files[0].length, 9);
  assert.throws(() => f.redo(id, "files"), /calendar/); assert.equal(plan.planOf(C).outside[0].waiting, 1);
  const later = new Date(Date.parse(slot) + 86_400_000).toISOString(); await (await f.schedule(id, later)).sending; assert.deepEqual(bf.posts.map((p) => p.dueAt), [later, later]); assert.equal(bf.files.length, 2, "moving doesn't send it again");
  const other = add(); await (await f.schedule(other, slot)).sending; await plan.swap(C, id, other); assert.deepEqual([slotOf(id), slotOf(other)], [slot, later]); assert.deepEqual(bf.posts.map((p) => p.dueAt), [slot, slot, later, later]);
  await (await f.schedule(id, null)).sending; assert.equal(bf.posts.length, 2); assert.equal(row(id), undefined);
});
test("Buffer: fills the places as they open, and a refusal for lack of room isn't a failure", async () => {
  bf.limit = 1; await link(); setRhythm(C, { on: true, ahead: 0 }); const a = add("ready", null, ["tiktok"]), b = add("ready", null, ["tiktok"]);
  for (const id of [a, b]) await (await f.schedule(id, undefined)).sending; assert.equal(bf.posts.length, 1); assert.equal(row(b), undefined);
  run("UPDATE posts SET at='2026-01-01T00:00:00Z', url='https://x' WHERE video=?", a); setSlot(a, null); await pilot().tick(); assert.equal(bf.posts.length, 2); assert.equal(row(b)!.state, "done");
  const c = add("ready", null, ["instagram"]); bf.refuse = { __typename: "LimitReachedError", message: "full" }; await (await f.schedule(c, undefined)).sending; assert.equal(row(c, "instagram"), undefined, "it stays waiting for room"); bf.refuse = null;
});
test("Buffer: an answer that got lost doesn't post twice, and a refusal can be tried again", async () => {
  await link(); const id = add("ready", null, ["tiktok"]); bf.lose = true; await assert.rejects(f.publish(id, "tiktok", "en-US", {})); assert.equal(row(id)!.state, "error");
  await f.publish(id, "tiktok", "en-US", {}); assert.equal(bf.posts.length, 1); assert.equal(bf.posts[0].mode, "shareNow"); assert.equal(bf.files.length, 1); assert.deepEqual([row(id)!.state, row(id)!.visibility, row(id)!.external_id], ["done", "public", "p1"]);
  const other = add("ready", null, ["tiktok"]); bf.refuse = { __typename: "InvalidInputError", message: "too long" }; await assert.rejects(f.publish(other, "tiktok", "en-US", {}), /too long/); bf.refuse = null; await f.publish(other, "tiktok", "en-US", {}); assert.equal(bf.files.length, 2); assert.equal(bf.posts.length, 2);
});
test("Buffer: publishing everywhere opens now what waits there, and one refusal doesn't stop the other", async () => {
  await link(); const id = add(), slot = new Date(Date.now() + 5 * 86_400_000).toISOString(), all = ["tiktok", "instagram"].map((platform) => ({ platform, language: "en-US" }));
  setSlot(id, slot); await f.publish(id, "tiktok", "en-US", { visibility: "public", at: slot }); assert.equal(bf.posts[0].mode, "customScheduled");
  assert.equal((await send(`videos/${id}/publish-all`, { targets: [{ platform: "x", language: "en-US" }], visibility: "public" })).status, 400);
  await f.publishAll(id, all, "public");
  assert.deepEqual(bf.posts.map((p) => [p.channelId, p.mode]), [["tk", "shareNow"], ["ig", "shareNow"]]); assert.deepEqual([row(id)!.state, row(id)!.at, row(id, "instagram")!.state], ["done", null, "done"]); assert.equal(slotOf(id), null);
  const other = add(); bf.refuse = { __typename: "LimitReachedError", message: "Too many posts" }; await f.publishAll(other, all, "public");
  assert.deepEqual(all.map((t) => [row(other, t.platform)!.state, row(other, t.platform)!.detail]), [["error", "Too many posts"], ["error", "Too many posts"]]);
  bf.refuse = null; await f.publishAll(other, all, "public"); assert.deepEqual(all.map((t) => row(other, t.platform)!.state), ["done", "done"]); assert.equal(bf.posts.length, 4);
});
test("Buffer: finds out what went out and what failed", async () => {
  await link(); const ids = [add("ready", null, ["tiktok"]), add("ready", null, ["tiktok"]), add("ready", null, ["tiktok"])]; for (const id of ids) await f.publish(id, "tiktok", "en-US", {});
  Object.assign(bf.posts[0], { status: "sent", externalLink: "https://www.tiktok.com/@x/video/1" }); Object.assign(bf.posts[1], { status: "error", error: { message: "The account was disconnected." } }); await pilot().tick();
  assert.equal(row(ids[0])!.url, "https://www.tiktok.com/@x/video/1"); assert.deepEqual([row(ids[1])!.state, row(ids[1])!.detail], ["error", "The account was disconnected."]); assert.equal(row(ids[2])!.state, "done");
  bf.posts = []; await pub.lookAtPosts(); assert.equal(row(ids[2]), undefined); assert.ok(row(ids[0]), "what went out isn't asked about again");
});
test("Buffer: a file over 100 MB goes in parts", async () => {
  await link(); const id = add("ready", null, ["tiktok"], 97 * 1024 * 1024); await f.publish(id, "tiktok", "en-US", {}); assert.equal(bf.parts, 97 * 1024 * 1024); assert.equal(bf.posts[0].input.assets[0].video.id, "asset-big");
});
test("pilot: sends to the line what the plan needs", async () => {
  sent.length = 0; for (let i = 0; i < 9; i++) add("later"); plan.changePlan(C, { on: true, ahead: 3 }); await pilot().tick(); assert.equal(sent.length, 1); assert.ok(sent[0].length >= 2 && sent[0].length <= 4); await pilot().tick(); assert.equal(sent.length, 1, "once they are being made, nothing else is sent");
  const mine = add("later"); queue.send([mine]); const p = pilot(), line = () => all<{ id: string }>("SELECT id FROM videos WHERE archived=0 AND place IS NOT NULL").map((v) => v.id);
  setRhythm(C, { days: [new Date(Date.now() + 86_400_000).getDay()] }); await p.follow(C); assert.ok(line().includes(mine)); assert.ok(line().length <= 2, "asking for less takes back what wasn't started"); setRhythm(C, { on: false }); await p.follow(C); assert.deepEqual(line(), [mine], "what the person sent stays");
});
test("scripts: bring the subject of each one", async () => {
  assert.equal((await send("scripts", { channel: C, scripts: [{}], series: [] })).status, 400); assert.equal(all("SELECT id FROM videos WHERE series='Rome' LIMIT 1").length, 1);
});
test("Buffer: a video posted now, before its day, isn't sent twice and leaves the plan", async () => {
  await link(); setRhythm(C, { on: true, ahead: 0 }); const id = add(); await (await f.schedule(id, undefined)).sending; assert.deepEqual(plan.planOf(C).items.map((v) => [v.id, v.state, v.active]), [[id, "ready", false]]);
  const going = send(`videos/${id}/publish-all`, { visibility: "public", targets: ["tiktok", "instagram"].map((platform) => ({ platform, language: "en-US" })) }); assert.equal((await going).status, 202);
  for (let i = 0; i < 200 && plan.planOf(C).items.length; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(slotOf(id), null); assert.deepEqual(plan.planOf(C).items, []); assert.deepEqual(plan.planOf(C).undated, []); assert.equal(bf.posts.length, 2, "what waited there for its date is gone or went out");
});
