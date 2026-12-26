// The registered AIs, who does what, hand edits and other versions, with a fake OpenRouter.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { ffmpeg } from "../../core/process.ts";

const data = fs.mkdtempSync(path.join(os.tmpdir(), "factory-ais-"));
Object.assign(process.env, { FACTORY_DATA: data, OPENROUTER_API_KEY: "test", FACTORY_WAIT_MS: "5" });
const asked: { model: string; system: string; message: string; search: boolean }[] = []; let refuse = "", crowded = 0, limit = "raw";
const reply = (line: string) => ({ title: "Ice", description: "D", tags: ["a"], sources: [{ claim: "a", url: "math" }], scenes: ["one", "two"].map((id) => ({ id, line: `${line} ${id}.`, visual: "ice", origin: "code", screen: { title: id } })) });
const fake = http.createServer(async (req, res) => {
  let body = ""; for await (const p of req) body += p;
  if (req.url!.includes("/audio/speech")) return void res.end(fs.readFileSync(path.join(data, "v.mp3")));
  const say = (text: string, cost = 0) => res.end(JSON.stringify({ choices: [{ message: { content: text } }], usage: { cost } }));
  if (req.url!.endsWith("/models")) return void res.end(JSON.stringify({ data: ["a/busy:free", "a/calm:free"].map((id) => ({ id, name: id, architecture: { output_modalities: ["text"] }, supported_parameters: ["temperature"], benchmarks: { design_arena: [{ category: "svg", elo: id.includes("busy") ? 9 : 1 }] } })) }));
  const { model, messages, plugins } = JSON.parse(body); asked.push({ model, system: messages[0].content, message: messages[1].content, search: Boolean(plugins) });
  if (crowded && crowded--) { res.statusCode = 429; return void res.end(JSON.stringify({ error: { message: limit, code: 429, metadata: { raw: limit } } })); }
  if (model === refuse) { res.statusCode = 500; return void res.end("busy"); }
  if (messages[0].content.includes("connection tests")) return say("OK");
  if (messages[1].content.includes("another version of only one scene")) return say(JSON.stringify({ line: "A fresh line.", screen: { title: "fresh" } }), .6);
  if (messages[0].content.includes("You write scripts")) return say(JSON.stringify(reply(`By ${model}`)), .6);
  res.statusCode = 400; res.end("{}");
});
const { createApi } = await import("../../api/server.ts"), { closeDatabase, run } = await import("../../core/database.ts"), { prepareRequest } = await import("../../core/request.ts"), { voiceOf } = await import("../../core/voice.ts"), { getVideo } = await import("../../core/factory.ts");
const api = createApi(), listen = (s: http.Server) => new Promise<void>((r) => s.listen(0, "127.0.0.1", r)), portOf = (s: http.Server) => (s.address() as AddressInfo).port;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = async (route: string, body?: object): Promise<any> => { const r = await fetch(`http://127.0.0.1:${portOf(api)}/api/${route}`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}); const j = await r.json(); return Array.isArray(j) ? j : { code: r.status, ...j }; };
const until = async (id: string, ok: (v: any) => boolean) => { for (let i = 0; i < 400; i++) { const v = await call(`videos/${id}`); if (ok(v)) return v; await new Promise((r) => setTimeout(r, 25)); } throw new Error(JSON.stringify(await call(`videos/${id}`))); };
const base = { channel: "curiosities", topic: "Why ice floats", duration: 15, languages: ["en-US"], platforms: ["tiktok"], limit_usd: 5 }, voice = { voice: "openrouter/x/y#a" };

before(async () => {
  execFileSync(ffmpeg("ffmpeg"), ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=220:duration=1.2", path.join(data, "v.mp3")]);
  await listen(fake); process.env.OPENROUTER_API_ORIGIN = `http://127.0.0.1:${portOf(fake)}`; await listen(api);
});
after(async () => { for (const s of [api, fake]) { s.closeAllConnections(); await new Promise((r) => s.close(r)); } closeDatabase(); fs.rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

let writer = "";
test("AIs: one only gets in after answering, and paid ones need a limit", async () => {
  assert.deepEqual((await call("options")).ais.map((a: { name: string }) => a.name), ["Claude", "Codex", "Best free"]);
  assert.match((await call("ais", { name: "Paid", provider: "openrouter/a/b" })).error, /how much/);
  refuse = "a/b"; assert.match((await call("ais", { name: "Paid", provider: "openrouter/a/b", limit_usd: 1 })).error, /didn't answer/); refuse = "";
  assert.equal((await call("options")).ais.length, 3, "a refused AI isn't saved");
  const r = await call("ais", { name: "Writer", provider: "openrouter/a/b", limit_usd: 1 }); assert.equal(r.code, 201); writer = r.id;
  assert.match((await call("ais", { name: "writer", provider: "openrouter/a/c", limit_usd: 1 })).error, /this name/); assert.match((await call("ais", { name: "Other", provider: "openrouter/a/b", limit_usd: 1 })).error, /already on the list/);
});
test("AIs: one kept for text isn't offered for video, and the default does everything", async () => {
  const kinds = async () => Object.fromEntries((await call("options")).ais.map((a: { id: string; kind: string | null }) => [a.id, a.kind])), free = { name: "Best free", provider: "openrouter/best:free" }, change = (id: string, x: object) => call(`ais/${id}`, x);
  assert.deepEqual(Object.values(await kinds()), [null, null, null, null], "what was there before does both");
  assert.equal((await change("free", { ...free, kind: "text" })).code, 200); assert.equal((await kinds()).free, "text"); await change("free", free); assert.equal((await kinds()).free, "text", "it stays when nothing is said");
  assert.match((await call("flow", { ais: { scenes: "free" } })).error, /another kind of job/); assert.match((await call("flow", { economy: { on: true, roles: ["review"], wait: "hour" } })).error, /another kind of job/);
  assert.equal((await call("flow", { ais: { translation: "free" } })).code, 200); assert.match((await change("free", { ...free, kind: "video" })).error, /other list/); assert.equal((await kinds()).free, "text");
  assert.equal((await call("flow", { ais: { translation: "" } })).code, 200); assert.equal((await change("free", { ...free, kind: "video" })).code, 200); assert.match((await change("free", { ...free, isDefault: true, kind: "video" })).error, /every job/);
  assert.match((await change("claude", { name: "Claude", provider: "claude-code", kind: "text" })).error, /every job/); assert.equal((await change("free", { ...free, kind: "x" })).code, 400);
  assert.equal((await change("free", { ...free, isDefault: true })).code, 400, "one kept for a kind can't become the default"); assert.equal((await change("free", { ...free, kind: "both" })).code, 200); assert.equal((await kinds()).free, null);
});
test("AIs: the best free one gives its place to the next when it is busy", async () => {
  const { providers } = await import("../../providers/index.ts"); refuse = "a/busy:free"; asked.length = 0;
  assert.equal(providers.text.openrouter.isPaid("best:free"), false);
  assert.equal((await providers.text.openrouter.generate({ system: "connection tests", message: "x", model: "best:free" })).text, "OK"); refuse = "";
  assert.deepEqual(asked.map((a) => a.model), ["a/busy:free", "a/calm:free"]);
});
test("AIs: a crowded model gets two more chances, and the message says what to do", async () => {
  const { providers } = await import("../../providers/index.ts"), ask = (model: string) => providers.text.openrouter.generate({ system: "connection tests", message: "x", model });
  crowded = 2; asked.length = 0; assert.equal((await ask("a/b")).text, "OK"); assert.equal(asked.length, 3);
  crowded = 3; const { error } = await call("ais", { name: "Full", provider: "openrouter/a/full:free" }); assert.match(error, /crowded right now.*Best free/); assert.doesNotMatch(error, /[{}]/);
  crowded = 1; asked.length = 0; assert.equal((await ask("best:free")).text, "OK"); assert.deepEqual(asked.map((a) => a.model), ["a/busy:free", "a/calm:free"], "the best free one switches at once");
  crowded = 9; limit = "Rate limit exceeded: free-models-per-day"; asked.length = 0; await assert.rejects(ask("best:free"), /come back tomorrow/); assert.equal(asked.length, 1); crowded = 0;
});
test("who does what: the general choice reaches new videos, and a removed AI gives way to the default", async () => {
  assert.equal((await call("flow", { ais: { script: writer }, notes: { script: "Use a joke." }, voices: { "en-US": "en-US-AvaNeural" }, pace: "slow", approve: ["script"], ready: "create" })).code, 200);
  let p = prepareRequest(base); assert.equal(p.providers.script, "openrouter/a/b"); assert.equal(p.providers.scenes, "claude-code"); assert.equal(p.notes!.script, "Use a joke."); assert.deepEqual(p.approve, ["script"]);
  assert.deepEqual(voiceOf(p, "en-US"), { name: "US English", voice: "en-US-AvaNeural", speed: "-12%" });
  assert.equal(prepareRequest({ ...base, providers: { script: "codex" } }).providers.script, "codex", "the video's own choice wins");
  assert.equal((await call(`ais/${writer}/remove`, { removed: true })).code, 200); assert.equal(prepareRequest(base).providers.script, "claude-code");
  await call(`ais/${writer}/remove`, { removed: false }); p = prepareRequest(base); assert.equal(p.providers.script, "openrouter/a/b");
  assert.equal((await call("ais/claude", { name: "Claude", provider: "claude-code", isDefault: true })).code, 200); assert.match((await call("ais/claude/remove", { removed: true })).error, /default/);
  for (const bad of [{ ais: { script: "nobody" } }, { voices: { "en-US": "x" } }, { visibility: "all" }, { strange: 1 }]) assert.equal((await call("flow", bad)).code, 400);
});
test("costs: a registered AI has its own limit, apart from the video's", async () => {
  const { create } = await import("../../core/factory.ts"), { authorize } = await import("../../core/ai.ts"), request = { ...base, limit_usd: 0 }, id = create(request), p = prepareRequest(request);
  authorize(id, p, null, "Text", "openrouter/a/b"); assert.throws(() => authorize(id, p, null, "Text", "openrouter/a/other"), /left in the limit/);
  run("INSERT INTO spending VALUES (?,'script','openrouter/a/b',1,'')", id); assert.throws(() => authorize(id, p, null, "Text", "openrouter/a/b"), /most it may spend/);
  assert.equal((await getVideo(id)).allowed_usd, 1);
});
test("script: is edited by hand, and another AI writes one scene without touching the rest", async () => {
  const { create } = await import("../../core/factory.ts"), id = create({ ...base, providers: { ...voice } }), file = path.join(data, "videos", id, "script.en-US.json"), read = () => JSON.parse(fs.readFileSync(file, "utf8")) as ReturnType<typeof reply>;
  asked.length = 0; await call(`videos/${id}/resume`, {}); await until(id, (v) => v.status === "waiting");
  assert.ok(asked[0].search); assert.match(asked[0].message, /Use a joke\./);
  const s = read(); s.scenes.reverse(); s.scenes[0].line = "Mine."; s.scenes.push({ id: "new1", line: "Added.", visual: "", origin: "code", screen: { title: "" } });
  assert.deepEqual(await call(`videos/${id}/script`, { script: s }), { code: 200, again: false });
  assert.deepEqual(read().scenes.map((c) => [c.id, c.line, c.visual]), [["two", "Mine.", "ice"], ["one", "By a/b one.", "ice"], ["new1", "Added.", "Added."]]);
  assert.match((await call(`videos/${id}/script`, { script: { ...s, scenes: [{ ...s.scenes[0], line: " " }] } })).error, /scene 1/);

  assert.equal((await call(`videos/${id}/try`, { what: "drawing", scene: "one", ai: writer })).code, 400, "nothing was drawn yet");
  asked.length = 0; assert.equal((await call(`videos/${id}/try`, { what: "line", scene: "one", ai: writer, reason: "Too dry" })).code, 202);
  let v = await until(id, (x) => x.other?.state !== "working"); assert.equal(v.other.detail, undefined); assert.equal(v.other.state, "ready"); assert.equal(asked[0].search, false); assert.match(asked[0].message, /Too dry/);
  assert.deepEqual(v.other.script.scenes.map((c: { line: string }) => c.line), ["Mine.", "A fresh line.", "Added."]); assert.equal(read().scenes[1].line, "By a/b one.", "the video waits for the person");
  await call(`videos/${id}/script`, { script: v.other.script, authors: { scenes: { one: "openrouter/a/b" } } }); v = await call(`videos/${id}`); assert.equal(v.other, null); assert.equal(v.authors.scenes.one, "openrouter/a/b");

  // Changing the setup of one video doesn't change the others, and a finished step keeps what it has.
  assert.equal((await call(`videos/${id}/setup`, { ais: { script: "claude" } })).code, 400);
  assert.equal((await call(`videos/${id}/setup`, { ais: { scenes: writer }, notes: { scenes: "No people" }, ready: "wait" })).code, 200);
  v = await call(`videos/${id}`); assert.equal(v.request.providers.scenes, "openrouter/a/b"); assert.equal(v.flow.notes.scenes, "No people"); assert.equal(v.held, true); assert.equal(prepareRequest(base).providers.scenes, "claude-code");
  await call(`videos/${id}/approve`, { step: "script" }); v = await until(id, (x) => x.stage === "ready");
  // After the narration, a new line is recorded again and the video goes back to where it was.
  const again = read(); again.scenes[0].line = "Mine, once more."; assert.equal((await call(`videos/${id}/script`, { script: again })).again, true); v = await until(id, (x) => x.stage === "ready" && !x.active);
  assert.match(fs.readFileSync(path.join(data, "videos", id, "voice/en-US/captions.srt"), "utf8"), /once more/);
  again.title = "Only the title"; assert.equal((await call(`videos/${id}/script`, { script: again })).again, false); assert.equal((await call(`videos/${id}`)).stage, "ready");
});
test("models: each step can use its own model of an AI, and goes back when the AI leaves", async () => {
  const { aiFor, choiceOf } = await import("../../core/ais.ts"), { changeGeneral, flowOf, generalView, general, asRequest } = await import("../../core/flow.ts");
  assert.deepEqual([aiFor("claude:haiku")?.provider, aiFor("claude:haiku")?.name, aiFor("claude")?.provider], ["claude-code/haiku", "Claude Haiku", "claude-code"]);
  for (const bad of ["claude:", "claude:a b", "claude:../x", "free:haiku", "nobody:haiku", ""]) assert.equal(aiFor(bad), null, bad);
  assert.deepEqual([choiceOf("claude-code/haiku"), choiceOf("claude-code"), choiceOf("openrouter/not/registered")], ["claude:haiku", "claude", null]);
  const before = general().ais;
  changeGeneral({ ais: { translation: "claude:haiku", scenes: "claude:opus" } });
  const p = asRequest(general()).providers; assert.deepEqual([p.translation, p.scenes], ["claude-code/haiku", "claude-code/opus"]);
  assert.equal(generalView().ais.translation, "claude:haiku"); assert.equal(generalView().chosen.translation, true);
  assert.equal(flowOf({ providers: p, approve: [] } as never, false).ais.scenes, "claude:opus");
  assert.throws(() => changeGeneral({ ais: { review: "claude:a b" } }), /isn't on the list/);
  changeGeneral({ ais: { translation: before.translation ?? "", scenes: before.scenes ?? "" } });
});
