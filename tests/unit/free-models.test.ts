import assert from "node:assert/strict";
import { test } from "node:test";
import { freeModels, pickFree } from "../../providers/openrouter.ts";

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
