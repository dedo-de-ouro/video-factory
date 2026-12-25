import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
const data = fs.mkdtempSync(path.join(os.tmpdir(), "factory-lab-")), before = process.env.OPENROUTER_API_KEY;
Object.assign(process.env, { FACTORY_DATA: data, OPENROUTER_API_KEY: "test" });
const text = (id: string, price: string) => ({ id, name: `Maker: ${id} (free)`, created: 1, architecture: { input_modalities: ["text"], output_modalities: ["text"] }, supported_parameters: ["temperature"], pricing: { prompt: price, completion: price } });
globalThis.fetch = (async (url: string) => Response.json({ data: /videos\/models/.test(String(url)) ? [{ id: "v/one", name: "V: One", supported_durations: [5], supported_resolutions: ["720p"], supported_aspect_ratios: ["16:9"], pricing_skus: { duration_seconds_720p: "0.10" } }] : /output_modalities=image/.test(String(url)) ? [{ id: "i/one", name: "I: One", architecture: { input_modalities: ["text"] }, pricing: { prompt: "0", image_output: "0.000004" } }] : [text("a/free:free", "0"), text("a/other:free", "0"), text("a/paid", "0.00001"), text("a/paid:batch", "0.00001")] })) as typeof fetch;
const { bestNow, labCatalog, labFile, labView, startLab } = await import("../../core/lab.ts"), { providers } = await import("../../providers/index.ts"), { closeDatabase, one } = await import("../../core/database.ts"), { listAis } = await import("../../core/ais.ts");
after(() => { closeDatabase(); fs.rmSync(data, { recursive: true, force: true }); if (before === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = before; });
const answer = (words: number) => JSON.stringify({ title: "Cats", description: "D", tags: [], sources: [], scenes: [{ id: "one", line: Array(words).fill("word").join(" "), visual: "cat", origin: "code", screen: {} }] });
let reply: (model?: string) => string = () => answer(36); const seen: { message: string; search?: boolean; model?: string }[] = [], made: string[] = [];
const generate = async ({ message, model, search }: { message: string; model?: string; search?: boolean }) => { seen.push({ message, model, search }); await new Promise((r) => setTimeout(r, 50)); return { text: reply(model), usd: model === "a/paid" ? .04 : 0 }; };
providers.text["claude-code"] = { isPaid: () => false, ready: () => null, generate }; providers.text.openrouter = { ...providers.text.openrouter, generate };
const media = (type: string) => ({ ready: () => null, estimate: async () => null, generate: async ({ output, description }: { output: string; description: string }) => { made.push(`${type}: ${description}`); fs.writeFileSync(output, "x"); return { usd: .02 }; } });
providers.image.openrouter = media("image"); providers.video.openrouter = media("video");
const free = { type: "text", provider: "openrouter/a/free:free" }, paid = { type: "text", provider: "openrouter/a/paid" }, claude = { type: "text", provider: "claude-code" }, run = async (x: Record<string, unknown>) => (await startLab(x)).done;
const mine = { kind: "text", request: "Why cats land on their feet", duration: 15, language: "pt-BR" };

test("own tests: free, plan and paid ones are told apart, with about how much each costs", async () => {
  listAis(); const c = await labCatalog(), of = (l: typeof c.text) => l.map((e) => [e.type, e.provider, e.group]);
  assert.deepEqual(of(c.text).filter(([, p]) => p !== "codex"), [["text", "openrouter/a/free:free", "free"], ["text", "openrouter/a/other:free", "free"], ["text", "claude-code", "plan"], ["text", "claude-code/opus", "plan"], ["text", "claude-code/sonnet", "plan"], ["text", "claude-code/haiku", "plan"], ["text", "openrouter/a/paid", "paid"]]);
  assert.equal(c.text.find((e) => e.group === "paid")!.usd.toFixed(2), "0.07"); assert.equal(c.text[0].name, "a/free:free");
  assert.deepEqual(c.media.filter((e) => e.type !== "scene").map((e) => [e.type, e.group, e.usd.toFixed(3), e.formats!.length]), [["image", "paid", "0.017", 2], ["video", "paid", "0.500", 1]]);
});
test("own tests: everyone gets the person's words, and nothing is charged above what was on the screen", async () => {
  await assert.rejects(run({ ...mine, items: [free, paid], expected: 0 }), /price changed/); await assert.rejects(run({ ...mine, items: [free], search: true, expected: 0 }), /price changed/);
  assert.equal(seen.length, 0); assert.equal(labView().text, null);
  reply = (m) => (m === "a/free:free" ? "I can't" : answer(36));
  await run({ ...mine, items: [free, claude, paid], expected: .07 });
  const l = labView().text!, [bad, good, cost] = l.results; assert.equal(l.request, mine.request);
  assert.equal(bad.state, "error"); assert.deepEqual([good.state, good.spoken, good.usd], ["ready", 15, 0]); assert.equal(cost.usd, .04);
  assert.ok(seen.every((s) => s.message.includes(mine.request) && !s.search)); assert.equal(one<{ n: number }>("SELECT COUNT(*) n FROM videos")!.n, 0);
  assert.equal((await bestNow()).script.at(-1)!.id, "a/free:free", "the one that failed goes last"); assert.equal((await bestNow()).scenes[0].id, "a/free:free");
});
test("own tests: the same request adds to the results, and another one starts over", async () => {
  reply = () => answer(36); await run({ ...mine, items: [free] }); assert.deepEqual(labView().text!.results.map((r) => r.state), ["ready", "ready", "ready"]);
  await run({ ...mine, request: "Why dogs dig", items: [claude] }); assert.equal(labView().text!.results.length, 1);
  const { done } = await startLab({ ...mine, request: "Why dogs dig", items: [free] }); await assert.rejects(run({ ...mine, items: [free] }), /current test/); await done;
  for (const x of [{ items: [] }, { items: [free, free] }, { items: [{ type: "text", provider: "openrouter/a/gone" }] }, { request: "" , items: [free] }, { kind: "x", items: [free] }, { duration: 7, items: [free] }]) await assert.rejects(run({ ...mine, ...x }));
});
test("own tests: pictures and videos keep their files, and a wrong format is refused before paying", async () => {
  const image = { type: "image", provider: "openrouter/i/one" }, video = { type: "video", provider: "openrouter/v/one" }, x = { kind: "media", request: "An orange cat falling", items: [image, video], expected: .52 };
  await assert.rejects(run({ ...x, format: "9:16" }), /doesn't make videos in this format/); assert.equal(made.length, 0);
  await run({ ...x, format: "16:9" }); assert.deepEqual(made.sort(), ["image: An orange cat falling", "video: An orange cat falling"]);
  const files = labView().media!.results.map((r) => r.file); assert.ok(files.every((f) => labFile(f))); assert.equal(labFile("../text.json"), null);
  await run({ ...x, request: "A dog", format: "16:9", items: [image] }); assert.ok(files.every((f) => !labFile(f)), "the old files go away");
});
