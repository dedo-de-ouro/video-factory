// Scripts that come ready from outside the factory. Any AI asked to write makes the test fail.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { ffmpeg } from "../../core/process.ts";

const data = fs.mkdtempSync(path.join(os.tmpdir(), "factory-bring-"));
Object.assign(process.env, { FACTORY_DATA: data, OPENROUTER_API_KEY: "test", FACTORY_WAIT_MS: "5" });
let written = 0;
const fake = http.createServer(async (req, res) => {
  for await (const _ of req) { /* reads it all */ }
  if (req.url!.includes("/audio/speech")) return void res.end(fs.readFileSync(path.join(data, "v.mp3")));
  written++; res.statusCode = 400; res.end("{}");
});
const listen = (s: http.Server) => new Promise<void>((r) => s.listen(0, "127.0.0.1", r)), portOf = (s: http.Server) => (s.address() as AddressInfo).port;
const { createApi } = await import("../../api/server.ts"), { closeDatabase } = await import("../../core/database.ts"), api = createApi();
const call = async (route: string, body?: object) => { const r = await fetch(`http://127.0.0.1:${portOf(api)}/api/${route}`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}); return { code: r.status, body: await r.json() as any }; };
const until = async (stage: string, n: number) => { for (let i = 0; i < 400; i++) { const l = (await call("queue")).body.videos.filter((v: any) => v.stage === stage); if (l.length === n) return l; await new Promise((r) => setTimeout(r, 25)); } throw new Error(JSON.stringify((await call("queue")).body)); };
const m = "openrouter/x/y", request = { channel: "curiosities", languages: ["en-US"], platforms: ["tiktok"], approve: ["script"], limit_usd: 5, providers: { script: m, scenes: m, translation: m, review: m, voice: "openrouter/x/y#a" } };
const script = (title: string, screen: object = { title }, more: object = {}) => ({ title, description: "D", tags: ["a"], sources: [{ claim: "a", url: "math" }], scenes: [{ id: "c0", line: `This is ${title}, just as it was written.`, visual: title, origin: "code", screen, ...more }] });

before(async () => {
  execFileSync(ffmpeg("ffmpeg"), ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=220:duration=1.2", path.join(data, "v.mp3")]);
  await listen(fake); process.env.OPENROUTER_API_ORIGIN = `http://127.0.0.1:${portOf(fake)}`; await listen(api);
});
after(async () => { for (const s of [api, fake]) { s.closeAllConnections(); await new Promise((r) => s.close(r)); } closeDatabase(); fs.rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

test("ready scripts: a wrong one says why, and nothing is created", async () => {
  const { body } = await call("scripts/check", { ...request, scripts: [script("Alpha"), { name: "notes" }, null, script("Beta", { title: "x" }, { origin: "nowhere" })] });
  assert.deepEqual(body[0], { title: "Alpha", seconds: 5, scenes: 1, sources: 1, here: false });
  assert.match(body[1].error, /isn't a script/); assert.match(body[2].error, /isn't a script/); assert.match(body[3].error, /origin accepts/);
  const wrong = await call("scripts", { ...request, approved: true, scripts: [script("Alpha"), { name: "notes" }] });
  assert.equal(wrong.code, 400); assert.match(wrong.body.error, /^Script 2: This isn't a script/);
  assert.equal((await call("scripts", { ...request, scripts: [] })).code, 400);
  assert.equal((await call("scripts", { ...request, scripts: Array(51).fill(script("Alpha")) })).code, 400);
  assert.equal((await call("scripts/check", { ...request, platforms: [], scripts: [script("Alpha")] })).code, 400, "a wrong choice isn't blamed on the script");
  assert.equal((await call("queue")).body.videos.length, 0);
});

test("ready scripts: a board style asks for the texts of the board", async () => {
  const board = (await call("options")).body.styles.find((s: any) => s.handwritten).id;
  const { body } = await call("scripts/check", { ...request, style: board, scripts: [script("Alpha"), script("Beta", { t1: "Water left *rich mud*" })] });
  assert.match(body[0].error, /t1/); assert.equal(body[1].error, undefined);
});

test("ready scripts: the approved ones are narrated and stop there, word for word, without any AI", { timeout: 60_000 }, async () => {
  assert.equal((await call("scripts", { ...request, approved: true, scripts: [script("Alpha"), script("Beta")] })).code, 201);
  const l = await until("ready", 2), alpha = l.find((v: any) => v.title === "Alpha");
  assert.equal((await call(`videos/${alpha.id}/files/script.en-US.json`)).body.scenes[0].line, "This is Alpha, just as it was written.");
  assert.equal(alpha.queued, false); assert.equal(written, 0);
  assert.equal((await call("scripts/check", { ...request, scripts: [script("Alpha")] })).body[0].here, true, "says it is already here");
});

test("ready scripts: the others wait for the person", { timeout: 60_000 }, async () => {
  // Even when the request doesn't ask for an approval: only "approved" says it was read.
  await call("scripts", { ...request, approve: [], scripts: [script("Gamma")] });
  const [gamma] = await until("approve", 1); assert.equal(gamma.step, "script");
  assert.equal((await call(`videos/${gamma.id}/approve`, { step: "script" })).code, 202);
  await until("ready", 3); assert.equal(written, 0);
});
