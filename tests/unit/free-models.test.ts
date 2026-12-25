import assert from "node:assert/strict";
import { test } from "node:test";
import { freeModels, pickFree, pickImages, pickVideos, rankFree } from "../../providers/openrouter.ts";

test("free models: only the ones that can write a scene, best at drawing first, without inventing a score", () => {
  const model = (id: string, more = {}) => ({ id, name: `${id} (free)`, architecture: { input_modalities: ["text"], output_modalities: ["text"] }, top_provider: { max_completion_tokens: 65_536 }, supported_parameters: ["temperature"], ...more });
  const drew = (elo: number) => ({ benchmarks: { design_arena: [{ category: "website", elo: 9000 }, { category: "svg", elo }], artificial_analysis: { intelligence_index: null } } });
  const list = pickFree([model("a/untested:free"), model("a/good:free", drew(1100)), model("a/best:free", { ...drew(1300), architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] } }),
    model("a/paid"), model("~a/latest:free"), model("a/short:free", { top_provider: { max_completion_tokens: 8192 } }), model("a/tools:free", { supported_parameters: ["tools"] }), model("a/painter:free", { architecture: { output_modalities: ["image"] } })]);
  assert.deepEqual(list.map((m) => m.id), ["a/best:free", "a/good:free", "a/untested:free"]);
  assert.deepEqual(list[0], { id: "a/best:free", name: "a/best:free", drawing: 1300, intelligence: null, sees: true });
  assert.equal(list[2].drawing, null);
});

test("free models: the list is kept until someone asks for a new one, and a failed update doesn't lose it", async (t) => {
  const before = process.env.OPENROUTER_API_KEY; process.env.OPENROUTER_API_KEY = "test";
  t.after(() => { if (before === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = before; });
  let name = "a/one:free", ok = true;
  const net = t.mock.method(globalThis, "fetch", async () => ok ? Response.json({ data: [{ id: name, name, architecture: { output_modalities: ["text"] }, supported_parameters: ["temperature"] }] }) : new Response("busy", { status: 503 }));
  const ids = async (fresh?: boolean) => (await freeModels(fresh)).models.map((m) => m.id);
  assert.deepEqual(await ids(), ["a/one:free"]);
  name = "a/two:free";
  assert.deepEqual(await ids(), ["a/one:free"]); assert.equal(net.mock.callCount(), 1);
  assert.deepEqual(await ids(true), ["a/two:free"]);
  ok = false;
  await assert.rejects(ids(true)); assert.deepEqual(await ids(), ["a/two:free"]);
});

test("free models: each job has its own best one", () => {
  const m = (id: string, drawing: number | null, intelligence: number | null, sees = false) => ({ id, name: id, drawing, intelligence, sees }), l = [m("draws", 1300, null), m("smart", 1100, 20, true), m("eyes", null, null, true), m("plain", null, null)];
  const ids = (...x: Parameters<typeof rankFree> extends [unknown, ...infer R] ? R : never) => rankFree(l, ...x).map((x) => x.id);
  assert.deepEqual(ids("scenes"), ["draws", "smart", "eyes", "plain"]); assert.deepEqual(ids("script"), ["smart", "draws", "eyes", "plain"]); assert.deepEqual(ids("review"), ["smart", "eyes"]);
  assert.deepEqual(ids("translation", { smart: false, plain: true }), ["plain", "draws", "eyes", "smart"], "one that failed the person's test goes last, and one that passed comes before the ones without a score");
});
test("pictures and videos: only models that work from a text alone, with a price, cheapest first", () => {
  const image = (id: string, output: string, more = {}) => ({ id, name: id, architecture: { input_modalities: ["text"], output_modalities: ["image"] }, pricing: { prompt: "0", image_output: output }, ...more });
  const l = pickImages([image("a/big", "0.00001"), image("a/small", "0.000002"), image("a/small:batch", "0.000001"), image("a/remove-background", "0.000001"), image("a/eyes", "0.000001", { architecture: { input_modalities: ["image"] } }), image("a/none", "0")]);
  assert.deepEqual(l.map((m) => [m.id, m.usd.toFixed(3)]), [["a/small", "0.008"], ["a/big", "0.042"]]);
  const video = (id: string, more = {}) => ({ id, name: id, supported_durations: [4, 6], supported_resolutions: ["720p"], supported_aspect_ratios: ["16:9", "9:16"], pricing_skus: { duration_seconds_720p: "0.10" }, ...more });
  const v = pickVideos([video("v/ok"), video("v/wide", { supported_aspect_ratios: ["16:9"], pricing_skus: { cents_per_second_output: "5" } }), video("v/needs-picture", { required_input_modalities: ["text", "image"] }), video("v/tokens", { pricing_skus: { video_tokens: "0.1" } }), video("v/4k", { supported_resolutions: ["4K"] }), video("v/avatar", { supported_durations: null })], 5);
  assert.deepEqual(v.map((m) => [m.id, m.usd.toFixed(2), m.formats.length]), [["v/wide", "0.30", 1], ["v/ok", "0.60", 2]]);
});
