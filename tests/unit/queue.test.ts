// The two lines of work, with a fake OpenRouter. Scenes fail on purpose: what matters here is the order.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { ffmpeg } from "../../core/process.ts";

const data = fs.mkdtempSync(path.join(os.tmpdir(), "factory-queue-"));
Object.assign(process.env, { FACTORY_DATA: data, OPENROUTER_API_KEY: "test", FACTORY_WAIT_MS: "5" });
const drawn: string[] = []; let hold: Promise<void> | null = null;
const fake = http.createServer(async (req, res) => {
  let body = ""; for await (const p of req) body += p;
  if (req.url!.includes("/audio/speech")) return void res.end(fs.readFileSync(path.join(data, "v.mp3")));
  const { messages } = JSON.parse(body), about = /(Alpha|Beta|Gamma|Delta)/.exec(JSON.stringify(messages.at(-1)))?.[1] ?? "?";
  if (!messages[0].content.includes("You write scripts")) { drawn.push(about); await hold; res.statusCode = 400; return void res.end("{}"); }
  res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ title: about, description: "D", tags: ["a"], sources: [{ claim: "a", url: "math" }], scenes: [{ id: "c0", line: `This is ${about}.`, visual: about, origin: "code", screen: { title: about } }] }) } }], usage: { cost: 0 } }));
});
const listen = (s: http.Server) => new Promise<void>((r) => s.listen(0, "127.0.0.1", r)), portOf = (s: http.Server) => (s.address() as AddressInfo).port;
const { createApi } = await import("../../api/server.ts"), { closeDatabase, run } = await import("../../core/database.ts"), { limitOf } = await import("../../providers/agents.ts"), { create } = await import("../../core/factory.ts");
interface Item { id: string; topic: string; stage: string | null; queued: boolean; status: string; place: number | null }
interface Answer { paused: boolean; until: number | null; videos: Item[]; error?: string }
let api = createApi();
const call = async (route: string, body?: object) => { const r = await fetch(`http://127.0.0.1:${portOf(api)}/api/${route}`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}); return { code: r.status, ...(await r.json()) as Answer }; };
const until = async (ok: (l: Item[]) => boolean) => { for (let i = 0; i < 400; i++) { const { videos } = await call("queue"); if (ok(videos)) return videos; await new Promise((r) => setTimeout(r, 25)); } throw new Error(`The line didn't get there: ${JSON.stringify((await call("queue")).videos)}`); };
const line = (l: Item[]) => l.filter((v) => v.stage === "creating" && v.queued).sort((a, b) => a.place! - b.place!).map((v) => v.topic);
const m = "openrouter/x/y", request = { channel: "curiosities", scenes: "code", duration: 15, languages: ["en-US"], platforms: ["tiktok"], approve: ["script"], limit_usd: 5, providers: { script: m, scenes: m, translation: m, review: m, voice: "openrouter/x/y#a" } };

before(async () => {
  execFileSync(ffmpeg("ffmpeg"), ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=220:duration=1.2", path.join(data, "v.mp3")]);
  await listen(fake); process.env.OPENROUTER_API_ORIGIN = `http://127.0.0.1:${portOf(fake)}`; await listen(api);
});
after(async () => { for (const s of [api, fake]) { s.closeAllConnections(); await new Promise((r) => s.close(r)); } closeDatabase(); fs.rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

test("queue: prepares many topics, waits for the person and follows the order", { timeout: 60_000 }, async () => {
  const old = create({ ...request, topic: "Made in the terminal" });
  assert.equal((await call("queue/pause", { paused: true })).paused, true);
  assert.equal((await call("topics", { ...request, topics: ["Alpha", "x"] })).code, 400);
  assert.equal((await call("queue")).videos.length, 1, "a wrong topic creates nothing");
  assert.equal((await call("topics", { ...request, topics: ["Alpha", "Beta", "Gamma"] })).code, 201);
  let l = await until((v) => v.filter((x) => x.stage === "approve").length === 3);
  assert.equal(l.find((v) => v.id === old)!.queued, false, "only starts what was asked for");
  const id = (t: string) => l.find((v) => v.topic === t)!.id;
  for (const t of ["Alpha", "Beta", "Gamma"]) await call(`videos/${id(t)}/approve`, { step: "script" });
  l = await until((v) => v.filter((x) => x.stage === "ready").length === 3);
  assert.deepEqual(drawn, [], "nothing is drawn before it is sent");

  l = (await call("queue/send", { ids: ["Alpha", "Beta", "Gamma"].map(id) })).videos; assert.deepEqual(line(l), ["Alpha", "Beta", "Gamma"]);
  l = (await call("queue/order", { ids: ["Gamma", "Alpha", "Beta"].map(id) })).videos; assert.deepEqual(line(l), ["Gamma", "Alpha", "Beta"]);
  assert.match((await call("queue/order", { ids: [id("Alpha")] })).error!, /line changed/);
  assert.equal((await call("queue/order", { ids: [id("Alpha"), id("Alpha"), id("Beta")] })).code, 400);
  l = (await call("queue/remove", { ids: [id("Alpha")] })).videos; assert.deepEqual(line(l), ["Gamma", "Beta"]); assert.equal(l.find((v) => v.topic === "Alpha")!.stage, "ready");
  assert.equal((await call("queue/remove", { ids: [id("Alpha")] })).code, 400);

  // A video from the New video screen goes to the end of the line by itself.
  await call("videos", { ...request, topic: "Delta" }); l = await until((v) => v.some((x) => x.topic === "Delta" && x.stage === "approve"));
  await call(`videos/${id("Delta")}/approve`, { step: "script" }); l = await until((v) => line(v).includes("Delta")); assert.deepEqual(line(l), ["Gamma", "Beta", "Delta"]);

  // Closing and opening the factory keeps the order and the pause.
  api.closeAllConnections(); await new Promise((r) => api.close(r)); closeDatabase(); api = createApi(); await listen(api);
  const again = await call("queue"); assert.equal(again.paused, true); assert.deepEqual(line(again.videos), ["Gamma", "Beta", "Delta"]); assert.deepEqual(drawn, []);

  // The one being made can't be moved or taken out. While it is drawn, scripts go on.
  let free = () => {}; hold = new Promise((r) => { free = r; });
  await call("queue/pause", { paused: false }); await until(() => drawn.length > 0); assert.deepEqual([...new Set(drawn)], ["Gamma"]);
  assert.equal((await call("queue/remove", { ids: [id("Gamma")] })).code, 400);
  await call("topics", { ...request, topics: ["Alpha two"] }); await until((v) => v.some((x) => x.topic === "Alpha two" && x.stage === "approve"));
  free(); l = await until((v) => line(v).length === 0 && v.filter((x) => x.status === "error").length === 3);
  assert.deepEqual([...new Set(drawn)], ["Gamma", "Beta", "Delta"], "a failure doesn't stop the others");
});
test("queue: a full plan makes the work wait, not fail", async () => {
  const clock = 1_000_000_000_000, soon = clock / 1000 + 3600;
  assert.equal(limitOf("You've hit your session limit · resets 3pm", { five: { used: 1, resets: soon }, week: { used: .4, resets: soon + 9999 } }, clock)!.until, soon * 1000);
  assert.equal(limitOf("Claude AI usage limit reached", undefined, clock)!.until, clock + 30 * 60_000);
  assert.equal(limitOf("The scene is too long", undefined, clock), null);
  const later = Date.now() + 60_000; run("INSERT INTO settings VALUES ('queue_until',?) ON CONFLICT DO UPDATE SET value=excluded.value", String(later));
  assert.equal((await call("queue")).until, later);
  await call("topics", { ...request, topics: ["Beta two"] }); const v = (await call("queue")).videos.find((x) => x.topic === "Beta two")!; assert.deepEqual([v.stage, v.queued, v.status], ["preparing", true, "pending"]);
  await call("queue/pause", { paused: false }); await until((l) => l.some((x) => x.topic === "Beta two" && x.stage === "approve"));
});
