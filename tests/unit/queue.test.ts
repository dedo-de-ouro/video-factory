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
const drawn: string[] = [], onWhiteboard = new Set<string>(), marker = { text: "" }; let hold: Promise<void> | null = null;
const fake = http.createServer(async (req, res) => {
  let body = ""; for await (const p of req) body += p;
  if (req.url!.includes("/audio/speech")) return void res.end(fs.readFileSync(path.join(data, "v.mp3")));
  const { messages } = JSON.parse(body), about = /(Alpha|Beta|Gamma|Delta)/.exec(JSON.stringify(messages.at(-1)))?.[1] ?? "?";
  if (!messages[0].content.includes("You write scripts")) { drawn.push(about); if (JSON.stringify(messages).includes(marker.text)) onWhiteboard.add(about); await hold; res.statusCode = 400; return void res.end("{}"); }
  res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ title: about, description: "D", tags: ["a"], sources: [{ claim: "a", url: "math" }], scenes: [{ id: "c0", line: `This is ${about}.`, visual: about, origin: "code", screen: { title: about } }] }) } }], usage: { cost: 0 } }));
});
const listen = (s: http.Server) => new Promise<void>((r) => s.listen(0, "127.0.0.1", r)), portOf = (s: http.Server) => (s.address() as AddressInfo).port;
const { createApi } = await import("../../api/server.ts"), { closeDatabase, run } = await import("../../core/database.ts"), { limitOf } = await import("../../providers/agents.ts"), { create } = await import("../../core/factory.ts"), { getChannel } = await import("../../core/registry.ts");
interface Item { id: string; topic: string; stage: string | null; queued: boolean; status: string; place: number | null; style?: string }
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
after(async () => { for (const s of [api, fake]) { s.closeAllConnections(); await new Promise((r) => s.close(r)); } /* What was being made still writes its last line. */ await new Promise((r) => setTimeout(r, 1500)); closeDatabase(); fs.rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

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

  // Ready or in line, what wasn't drawn yet can change its look. When one can't, none changes.
  const look = (style: string, ...t: string[]) => call("queue/style", { ids: t.map(id), style }), looks = (v: Item[]) => ["Alpha", "Beta", "Gamma"].map((t) => v.find((x) => x.topic === t)!.style ?? "");
  marker.text = JSON.stringify(getChannel("curiosities", true, "whiteboard").visual).slice(1, -1);
  const usual = looks(l); l = (await look("whiteboard", "Alpha", "Beta")).videos; assert.deepEqual(looks(l), ["whiteboard", "whiteboard", usual[2]]); assert.deepEqual(line(l), ["Gamma", "Beta"], "the line stays the same");
  assert.match((await look("animated-globe", "Alpha")).error!, /script made for it/); assert.match((await look("school-chalkboard", "Alpha")).error!, /no words for a handwritten/); assert.match((await look("nothing", "Alpha")).error!, /style from the list/);
  assert.match((await call("queue/style", { ids: [id("Alpha"), old], style: "flat-shapes" })).error!, /waiting to be drawn/); assert.equal((await look("whiteboard")).code, 400); assert.deepEqual(looks((await call("queue")).videos), ["whiteboard", "whiteboard", usual[2]]);
  await look("", "Alpha"); assert.deepEqual(looks((await call("queue")).videos), ["", "whiteboard", usual[2]]);

  // A video from the New video screen goes to the end of the line by itself.
  await call("videos", { ...request, topic: "Delta" }); l = await until((v) => v.some((x) => x.topic === "Delta" && x.stage === "approve"));
  await call(`videos/${id("Delta")}/approve`, { step: "script" }); l = await until((v) => line(v).includes("Delta")); assert.deepEqual(line(l), ["Gamma", "Beta", "Delta"]);

  // Closing and opening the factory keeps the order and the pause.
  api.closeAllConnections(); await new Promise((r) => api.close(r)); closeDatabase(); api = createApi(); await listen(api);
  const again = await call("queue"); assert.equal(again.paused, true); assert.deepEqual(line(again.videos), ["Gamma", "Beta", "Delta"]); assert.deepEqual(drawn, []);

  // The one being made can't be moved or taken out. While it is drawn, scripts go on.
  let free = () => {}; hold = new Promise((r) => { free = r; });
  await call("queue/pause", { paused: false }); await until(() => drawn.length > 0); assert.deepEqual([...new Set(drawn)], ["Gamma"]);
  assert.equal((await call("queue/remove", { ids: [id("Gamma")] })).code, 400); assert.match((await look("whiteboard", "Gamma")).error!, /waiting to be drawn/);
  await call("topics", { ...request, topics: ["Alpha two"] }); await until((v) => v.some((x) => x.topic === "Alpha two" && x.stage === "approve"));
  free(); l = await until((v) => line(v).length === 0 && v.filter((x) => x.status === "error").length === 3);
  assert.deepEqual([...new Set(drawn)], ["Gamma", "Beta", "Delta"], "a failure doesn't stop the others"); assert.deepEqual([...onWhiteboard], ["Beta"]);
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
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Wait = any;
test("economy: a crowded free AI makes the video wait, let others pass, and go to the plan's AI in the end", { timeout: 60_000 }, async () => {
  const { standIn } = await import("../../core/ais.ts"), { changeGeneral, generalView } = await import("../../core/flow.ts"), { prepareRequest } = await import("../../core/request.ts"), { readRequest } = await import("../../core/factory.ts"), { providers } = await import("../../providers/index.ts"), { one } = await import("../../core/database.ts");
  const { Busy } = await import("../../core/types.ts"), free = providers.text.openrouter, claude = providers.text["claude-code"], real = { f: free.generate, c: claude.generate, r: claude.ready }, codexReady = providers.text.codex.ready;
  let crowd = true, spentUntil: number | null = null; const by: string[] = [];
  const answer = (who: string, m: string) => { by.push(who); return { usd: 0, text: m.slice(m.indexOf("{")) }; };
  claude.ready = () => null; providers.text.codex.ready = () => "missing"; claude.generate = async (r) => answer("claude", r.message);
  free.generate = async (r) => { if (r.model !== "best:free") return real.f(r); if (crowd) { by.push("busy"); throw new Busy("crowded", spentUntil); } return answer("free", r.message); };
  const get = async (id: string): Promise<Wait> => (await call("queue")).videos.find((v) => v.id === id), when = async (id: string, ok: (v: Wait) => boolean) => { await until((l) => ok(l.find((v) => v.id === id))); return get(id); };
  const age = (id: string, x: object) => run("UPDATE videos SET wait=? WHERE id=?", JSON.stringify({ ...JSON.parse(one<{ wait: string }>("SELECT wait FROM videos WHERE id=?", id)!.wait), ...x }), id);
  try {
    assert.equal(standIn()!.name, "Claude"); assert.equal(prepareRequest({ channel: "curiosities", topic: "Mode off" }).wait, "");
    for (const bad of [{ roles: ["script"] }, { wait: "never" }, { on: 1 }, { other: 1 }]) assert.throws(() => changeGeneral({ economy: bad }));
    changeGeneral({ economy: { on: true } });
    const p = prepareRequest({ channel: "curiosities", topic: "Mode on" }); assert.deepEqual([p.wait, p.providers.translation, p.providers.review, p.providers.scenes, p.providers.script], ["hour", "openrouter/best:free", "openrouter/best:free", "claude-code", "claude-code"]);
    // Choosing an AI by hand takes the step out; turning the mode off brings back what was chosen before.
    changeGeneral({ ais: { review: "claude:haiku" } }); assert.deepEqual([generalView().economy.roles, generalView().ais.review], [["translation"], "claude:haiku"]);

    const { translation: _, review: __, ...rest } = request.providers, two = { ...request, languages: ["en-US", "pt-BR"], approve: ["preview"], providers: rest };
    const start = async (topic: string) => { const id = (await call("videos", { ...two, topic }) as Wait).id as string; return id; };
    const a = await start("Alpha waits"); let v = await when(a, (x) => x.waiting);
    assert.equal(v.status, "pending"); assert.equal(v.stage, "preparing"); assert.equal(v.waiting.then, "Claude");
    const min = (ms: number) => Math.round((ms - Date.now()) / 60_000); assert.deepEqual([min(v.waiting.retry), min(v.waiting.deadline)], [10, 60]);
    // The others go on, and the person can try at once.
    await call("topics", { ...request, topics: ["Beta passes"] }); await until((l) => l.some((x) => x.topic === "Beta passes" && x.stage === "approve"));
    const tries = by.length; await call(`videos/${a}/resume`, {}); await when(a, (x) => x.waiting && by.length > tries); assert.equal(by.at(-1), "busy");
    // After the hour, one last try and the AI of the plan does it.
    age(a, { since: Date.now() - 3_700_000 }); await call(`videos/${a}/resume`, {}); await when(a, (x) => x.step !== "translation");
    assert.deepEqual(by.slice(-2), ["busy", "claude"]); assert.equal(readRequest(a).providers.translation, "claude-code");

    // "ask" stops until the person decides.
    changeGeneral({ economy: { wait: "ask" } }); const b = await start("Gamma asks"); v = await when(b, (x) => x.waiting); assert.deepEqual([v.waiting.retry, v.queued, v.status], [null, false, "pending"]);
    assert.equal((await call(`videos/${b}/pass`, {})).code, 202); await when(b, (x) => x.step !== "translation"); assert.equal(by.at(-1), "claude"); assert.match((await call(`videos/${b}/pass`, {})).error!, /isn't waiting/);

    // "day" never leaves the free ones, and with no requests left it waits for them to come back.
    changeGeneral({ economy: { wait: "day" } }); spentUntil = Date.now() + 5 * 3_600_000; const c = await start("Delta waits"); v = await when(c, (x) => x.waiting); assert.deepEqual([v.waiting.retry, v.waiting.deadline, v.waiting.spent], [spentUntil, null, true]);
    crowd = false; await call(`videos/${c}/resume`, {}); await when(c, (x) => x.step !== "translation"); assert.equal(by.at(-1), "free");
    // With "hour", there is no point in waiting for tomorrow.
    crowd = true; changeGeneral({ economy: { wait: "hour" } }); const d = await start("Alpha now"); await when(d, (x) => x.step !== "translation" && x.step !== "script"); assert.deepEqual(by.slice(-2), ["busy", "claude"]);
    changeGeneral({ economy: { on: false } }); assert.equal(prepareRequest({ channel: "curiosities", topic: "Mode off" }).providers.translation, "claude-code");
  } finally { changeGeneral({ economy: { on: false, roles: ["translation", "review"], wait: "hour" }, ais: { review: "" } }); free.generate = real.f; claude.generate = real.c; claude.ready = real.r; providers.text.codex.ready = codexReady; }
});
test("queue: an approved video is rendered while another one is being drawn", { timeout: 30_000 }, async () => {
  const { videoFolder, save } = await import("../../core/config.ts"), files = { title: "T", description: "D", tags: [], sources: [], scenes: [{ id: "c0", line: "Epsilon.", visual: "x", origin: "code", screen: { title: "T" } }] };
  const [slow, ready] = ["Alpha is drawn", "Beta was approved"].map((topic) => create({ ...request, topic })), at = (id: string) => call("queue").then((q) => q.videos.find((v) => v.id === id)!);
  for (const id of [slow, ready]) { save(path.join(videoFolder(id), "script.en-US.json"), files); save(path.join(videoFolder(id), "voice", "en-US", "timings.json"), { language: "en-US", duration: 1, scenes: [{ id: "c0", start: 0, end: 1 }], captions: [] }); }
  for (const s of ["script", "translation", "voice"]) run("UPDATE steps SET state='done' WHERE video=? AND step=?", slow, s);
  run("UPDATE steps SET state='done' WHERE video=? AND step<>'files'", ready); fs.mkdirSync(path.join(videoFolder(ready), "final"), { recursive: true }); fs.writeFileSync(path.join(videoFolder(ready), "final", "en-US-9x16.mp4"), "video"); fs.writeFileSync(path.join(videoFolder(ready), "voice", "en-US", "captions.srt"), "1");
  let free = () => {}; hold = new Promise((r) => { free = r; }); const before = drawn.length;
  try {
    await call(`videos/${slow}/resume`, {}); for (let i = 0; drawn.length === before && i < 200; i++) await new Promise((r) => setTimeout(r, 25));
    assert.equal((await at(slow) as Item & { active: boolean }).active, true); await call(`videos/${ready}/resume`, {});
    for (let i = 0; (await at(ready)).status !== "ready" && i < 200; i++) await new Promise((r) => setTimeout(r, 25));
    assert.equal((await at(ready)).status, "ready"); assert.equal((await at(slow) as Item & { active: boolean }).active, true, "the drawing is still going on");
  } finally { free(); hold = null; }
  for (let i = 0; (await at(slow) as Item & { active: boolean }).active && i < 200; i++) await new Promise((r) => setTimeout(r, 25));
});
test("economy: drawings already made stay when another AI takes over", async () => {
  const { save, videoFolder } = await import("../../core/config.ts"), { passOn, readRequest } = await import("../../core/factory.ts"), { authorsOf } = await import("../../core/steps.ts"), { providers } = await import("../../providers/index.ts"), claude = providers.text["claude-code"], ready = claude.ready; claude.ready = () => null;
  try {
    const id = create({ ...request, topic: "Half drawn", wait: "hour", providers: { ...request.providers, scenes: "openrouter/best:free" } }), at = (...p: string[]) => path.join(videoFolder(id), ...p), scene = (x: string) => ({ id: x, line: `Line ${x}.`, visual: "ice", origin: "code", screen: { title: x } });
    save(at("script.en-US.json"), { title: "T", description: "D", tags: [], sources: [], scenes: [scene("a"), scene("b")] }); save(at("voice", "en-US", "timings.json"), { language: "en-US", duration: 4, scenes: [{ id: "a", start: 0, end: 2 }, { id: "b", start: 2, end: 4 }], captions: [] });
    for (const s of ["script", "translation", "voice"]) run("UPDATE steps SET state='done' WHERE video=? AND step=?", id, s);
    const { getChannel } = await import("../../core/registry.ts"), { keyOf } = await import("../../core/voice.ts"), p = readRequest(id), ch = getChannel(p.channel, true, p.style);
    const key = keyOf("code", "ice", { title: "a" }, ["Line a.", 2, p.providers.scenes, ch.visual, ch.guide, ch.colors, ch.character], []);
    for (const s of ["a", "b"]) { save(at("scenes", `${s}.html`), "<x>"); save(at("scenes", `${s}.key.json`), { key: s === "a" ? key : "from before a correction" }); }
    assert.equal(passOn(id), true); assert.equal(readRequest(id).providers.scenes, "claude-code");
    const stamp = (s: string) => JSON.parse(fs.readFileSync(at("scenes", `${s}.key.json`), "utf8")); assert.ok(stamp("a").chosen, "the finished one stays"); assert.equal(stamp("b").chosen, undefined, "an old one is drawn again");
    assert.deepEqual(authorsOf(id).drawings, { a: "openrouter/best:free" }); assert.equal(passOn(id), false);
  } finally { claude.ready = ready; }
});
