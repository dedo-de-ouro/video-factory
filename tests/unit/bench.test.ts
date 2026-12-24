import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
const data = fs.mkdtempSync(path.join(os.tmpdir(), "factory-bench-")), before = process.env.OPENROUTER_API_KEY;
Object.assign(process.env, { FACTORY_DATA: data, OPENROUTER_API_KEY: "test" });
const { benchPicture, benchView, digits, judge, lostIn, startBench } = await import("../../core/bench.ts"), { listAis } = await import("../../core/ais.ts"), { providers } = await import("../../providers/index.ts"), { closeDatabase, one, run } = await import("../../core/database.ts"), { readJson, ROOT } = await import("../../core/config.ts");
after(() => { closeDatabase(); fs.rmSync(data, { recursive: true, force: true }); if (before === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = before; });
const { translation } = readJson<{ translation: Record<string, { to: string; script: import("../../core/types.ts").Script }> }>(path.join(ROOT, "templates/tests/example.json")), base = translation["pt-BR"].script;
const answer = (line: string) => JSON.stringify({ title: "Ice", description: "D", tags: ["a"], sources: [{ claim: "a", url: "math" }], scenes: [{ id: "one", line, visual: "ice", origin: "code", screen: {} }] });
let reply: (m: string, model?: string) => string = () => ""; const seen: { images?: string[]; search?: boolean }[] = [];
providers.text["claude-code"] = { isPaid: () => false, ready: () => null, generate: async ({ message, images, search }) => { seen.push({ images, search }); return { text: reply(message), usd: 0 }; } };
providers.text.openrouter = { ...providers.text.openrouter, generate: async ({ message, model }) => ({ text: reply(message, model), usd: .6 }) };

test("AI tests: the example is the same for all, one that fails doesn't stop the others, and no video is created", async () => {
  listAis(); run("INSERT INTO ais (id, name, provider, limit_usd, sees) VALUES ('paid','Paid','openrouter/a/b',0.5,1)");
  reply = (_m, model) => (model ? "no idea" : answer(Array(36).fill("word").join(" ")));
  await startBench({ job: "script", ais: ["claude", "paid"], language: "pt-BR" });
  const [good, bad] = benchView().script;
  assert.deepEqual([good.ai, good.state, good.verdict], ["claude", "ready", { ok: true, code: "length", seconds: 15 }]); assert.equal(good.lines![0], "Ice"); assert.equal(seen[0].search, undefined, "no web search");
  assert.equal(bad.state, "error"); assert.match(bad.detail!, /most it may spend/); assert.equal(bad.usd, .6);
  assert.equal(one<{ n: number }>("SELECT COUNT(*) n FROM videos")!.n, 0); assert.deepEqual(benchView().scenes, []);
});
test("AI tests: a wrong reply gets one more chance, and the same test can't run twice at once", async () => {
  let n = 0; reply = () => (n++ ? answer("Too short.") : "{}");
  const going = startBench({ job: "script", ais: ["claude"], language: "en-US" }); assert.equal(benchView().script[0].state, "working");
  assert.throws(() => startBench({ job: "script", ais: ["claude"] }), /already running/); await going;
  assert.equal(n, 2); assert.equal((benchView().script[0].verdict as { ok: boolean }).ok, false);
  for (const bad of [{ job: "x", ais: ["claude"] }, { job: "script", ais: [] }, { job: "script", ais: ["nobody"] }, { job: "script", ais: ["claude"], language: "names" }]) assert.throws(() => startBench(bad));
});
test("AI tests: a translation keeps numbers and names", async () => {
  assert.equal(digits("1,000 and 9%"), digits("9% y 1.000"));
  const change = (f: (c: (typeof base.scenes)[number]) => object) => ({ ...base, scenes: base.scenes.map((c) => ({ ...c, line: `En ${c.line}`, ...f(c) })) });
  assert.deepEqual(lostIn(base, change(() => ({})), ["Titanic"]), []); assert.deepEqual(lostIn(base, base, ["Titanic"]), ["language"]);
  assert.deepEqual(lostIn(base, change((c) => (c.id === "why" ? { screen: { volume: "+90%" } } : { line: "The ship" })), ["Titanic"]), ["number", "name"]);
  for (const [l, { to, script }] of Object.entries(translation).filter(([k]) => k !== "names")) { assert.ok(translation[to], l); assert.ok(script.scenes.some((c) => c.line.includes("Titanic"))); }
});
test("AI tests: the review counts the mistakes put there on purpose", async () => {
  const placed = [{ frame: 2, kind: "wrong_number" }, { frame: 4, kind: "wrong_picture" }, { frame: 5, kind: "cut_text" }];
  assert.deepEqual(judge(placed, placed), { ok: true, code: "found", found: 3, of: 3, extra: 0 }); assert.equal(judge([placed[0], { frame: 1, kind: "empty" }], placed).found, 1);
  reply = () => JSON.stringify({ mistakes: placed.slice(0, 2).map((x) => ({ ...x, what: "Wrong" })) }); seen.length = 0;
  await startBench({ job: "review", ais: ["claude"], language: "pt-BR" });
  assert.equal(seen[0].images!.length, 5); assert.ok(seen[0].images!.every((f) => fs.existsSync(f))); assert.deepEqual(benchView().review[0].verdict, { ok: false, code: "found", found: 2, of: 3, extra: 0 });
  assert.equal(benchPicture("../../secret", "00000000"), null);
});
