// The stations of a video: handing a stopped step to another AI, doing a finished one again and choosing between two reviews.
import assert from "node:assert/strict";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

const data = fs.mkdtempSync(path.join(os.tmpdir(), "factory-stations-"));
Object.assign(process.env, { FACTORY_DATA: data, OPENROUTER_API_KEY: "test", OPENROUTER_API_ORIGIN: "http://127.0.0.1:1", FACTORY_WAIT_MS: "5" });
const { createApi } = await import("../../api/server.ts"), { closeDatabase, one, run } = await import("../../core/database.ts"), { create, readRequest, stateOf } = await import("../../core/factory.ts"), { save, videoFolder } = await import("../../core/config.ts");
const { chosenKey, sceneStates, readScript, authorsOf } = await import("../../core/steps.ts"), { doAgain } = await import("../../core/edit.ts"), { providers } = await import("../../providers/index.ts");
const api = createApi(), claude = providers.text["claude-code"], generate = claude.generate, ready = claude.ready;
const call = async (route: string, body?: object) => { const r = await fetch(`http://127.0.0.1:${(api.address() as AddressInfo).port}/api/${route}`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}); return { ...(await r.json()) as Record<string, any>, code: r.status } as Record<string, any>; };
const free = "openrouter/best:free", STEPS = ["script", "translation", "voice", "scenes", "preview", "generate", "score", "files"];
/** A video with everything before "step" done, and that step in the state given. */
function video(step: string, state: string, more: object = {}) {
  const id = create({ channel: "curiosities", topic: `Stations ${step} ${state}`, scenes: "code", duration: 15, languages: ["en-US"], platforms: ["tiktok"], providers: { script: free, translation: free, scenes: free, review: free }, ...more }), at = (...p: string[]) => path.join(videoFolder(id), ...p);
  const scene = (x: string) => ({ id: x, line: `Line ${x}.`, visual: "ice", origin: "code", screen: { title: x } });
  save(at("script.en-US.json"), { title: "T", description: "D", tags: [], sources: [], scenes: ["a", "b", "c"].map(scene) });
  save(at("voice", "en-US", "timings.json"), { language: "en-US", duration: 6, scenes: ["a", "b", "c"].map((x, i) => ({ id: x, start: i * 2, end: i * 2 + 2 })), captions: [] });
  for (const s of STEPS.slice(0, STEPS.indexOf(step))) run("UPDATE steps SET state='done' WHERE video=? AND step=?", id, s);
  run("UPDATE steps SET state=? WHERE video=? AND step=?", state, id, step);
  const draw = (x: string) => { save(at("scenes", `${x}.html`), "<x>"); save(at("scenes", `${x}.key.json`), { key: "", chosen: chosenKey(id, readScript(id, "en-US").scenes.find((c) => c.id === x)!) }); };
  return { id, at, draw };
}
before(async () => { claude.ready = () => null; claude.generate = async () => { throw new Error("no drawing in this test"); }; await new Promise<void>((r) => api.listen(0, "127.0.0.1", r)); });
after(async () => { claude.ready = ready; claude.generate = generate; api.closeAllConnections(); await new Promise((r) => api.close(r)); closeDatabase(); fs.rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

test("stations: another AI takes only the scenes that are missing or broken", async () => {
  const { id, at, draw } = video("scenes", "error"); draw("a"); draw("b");
  const state = () => sceneStates(id, readRequest(id), false).map((c) => [c.id, c.ready, c.ai]);
  assert.deepEqual(state(), [["a", true, free], ["b", true, free], ["c", false, free]]);
  save(at("check.json"), [{ scene: "b", serious: true, code: "missing_text", message: "x" }, { scene: "a", serious: true, code: "contrast", message: "x" }]);
  assert.deepEqual(state().map((x) => x[1]), [true, false, false], "a small slip is only a warning");
  save(at("authors.json"), { ...authorsOf(id), drawings: { a: free } });
  assert.match((await call(`videos/${id}/pass`, { ai: "nobody" })).error, /isn't on the list/);
  assert.equal((await call(`videos/${id}/pass`, { ai: "claude" })).code, 202); assert.equal(readRequest(id).providers.scenes, "claude-code");
  assert.deepEqual(state(), [["a", true, free], ["b", false, "claude-code"], ["c", false, "claude-code"]]);
  assert.equal(fs.existsSync(at("scenes", "b.key.json")), false, "the broken one is drawn again");
  const v = await call(`videos/${id}`); assert.equal(v.scenes.length, 3); assert.equal(v.then, "claude");
  const over = video("preview", "waiting"); assert.match((await call(`videos/${over.id}/pass`, { ai: "claude" })).error, /isn't waiting/);
  assert.ok(sceneStates(over.id, readRequest(over.id), true).every((c) => c.ready), "a finished step stays finished when the style changes");
});
test("stations: choosing one new drawing keeps the others, even when the style changed since", async () => {
  const { id, at } = video("preview", "waiting"), p = readRequest(id), ready = () => sceneStates(id, p, false).map((c) => c.ready);
  for (const x of ["a", "b", "c"]) { save(at("scenes", `${x}.html`), "<x>"); save(at("scenes", `${x}.key.json`), { key: "of the old style" }); }
  save(at("try", "b.html"), "<new>"); save(at("try", "b.json"), { ai: "claude-code", reason: "" });
  assert.deepEqual(ready(), [false, false, false]);
  const { saveScript } = await import("../../core/edit.ts"); assert.deepEqual(saveScript(id, { script: readScript(id, "en-US"), drawings: ["b"] }), { again: true });
  assert.deepEqual(ready(), [true, true, true]); assert.equal(fs.readFileSync(at("scenes", "b.html"), "utf8"), "<new>"); assert.equal(authorsOf(id).drawings.b, "claude-code");
});
test("stations: a finished narration is recorded again only when something changed", () => {
  const { id } = video("preview", "waiting"); assert.throws(() => doAgain(id, { step: "voice" }), /Choose another voice/); assert.throws(() => doAgain(id, { step: "scenes" }), /voice or translation/);
  assert.throws(() => doAgain(id, { step: "translation", ai: "claude" }), /hasn't been done/, "there is only one language");
  doAgain(id, { step: "voice", pace: "slow" }); assert.equal(readRequest(id).pace, "slow"); assert.equal(readRequest(id).providers.scenes, free, "nothing else changes");
  assert.deepEqual(["script", "translation", "voice", "scenes", "preview"].map((s) => stateOf(id, s)), ["done", "done", "pending", "pending", "pending"]);
  assert.throws(() => doAgain(id, { step: "voice", pace: "fast" }), /hasn't been done/);
});
test("stations: another AI translates again, with what the person asked for", () => {
  const { id } = video("score", "waiting", { languages: ["en-US", "pt-BR"] });
  assert.throws(() => doAgain(id, { step: "translation", ai: "free" }), /another AI, or say/); assert.throws(() => doAgain(id, { step: "translation", ai: "x" }), /isn't on the list/);
  doAgain(id, { step: "translation", ai: "claude", reason: "Shorter" }); assert.equal(readRequest(id).providers.translation, "claude-code"); assert.equal(stateOf(id, "script"), "done"); assert.equal(stateOf(id, "translation"), "pending");
  assert.equal(one<{ text: string }>("SELECT text FROM corrections WHERE video=? AND step='translation'", id)!.text, "Shorter");
});
test("stations: the other review counts only when it is chosen", async () => {
  const { id, at } = video("score", "waiting"), review = { score: 81, criteria: { hook: 81 }, comment: "Good opening." };
  assert.match((await call(`videos/${id}/keep-review`, {})).error, /isn't here any more/);
  save(at("try", "try.json"), { key: "k", state: "ready", what: "review", scene: null, ai: "claude-code", name: "Claude", reason: "", base: "", started: "", review });
  assert.equal((await call(`videos/${id}`)).scores.length, 0); assert.equal((await call(`videos/${id}/keep-review`, {})).code, 200);
  const v = await call(`videos/${id}`); assert.equal(v.scores[0].score, 81); assert.equal(v.scores[0].author, "claude-code"); assert.equal(v.other, null); assert.equal(v.status, "waiting"); assert.equal(v.request.providers.review, "claude-code");
  const early = video("preview", "waiting"); await call(`videos/${early.id}/try`, { what: "review", ai: "claude" }); assert.equal((await call(`videos/${early.id}`)).other, null, "there is nothing to review yet");
});
test("list: what is kept in memory follows the script and the steps already made", async () => {
  const { listVideos } = await import("../../core/factory.ts"), { estimate, recordRun } = await import("../../core/progress.ts");
  const { id, at } = video("scenes", "pending"), p = readRequest(id), mine = () => listVideos().find((v) => v.id === id)!, r = readScript(id, "en-US");
  assert.equal(mine().title, "T"); const before = mine().work!.drawing;
  save(at("script.en-US.json"), { ...r, title: "Another title", scenes: r.scenes.slice(0, 1) });
  assert.equal(mine().title, "Another title"); assert.equal(mine().work!.drawing, Math.round(before / 3));
  recordRun(id, p, "translation", 1, true); recordRun(id, p, "script", 10, true); assert.equal(estimate(p, id).seconds.script, 10);
  recordRun(id, p, "script", 30, true); assert.equal(estimate(p, id).seconds.script, 20);
  run("UPDATE steps SET state='done' WHERE video=? AND step='scenes'", id); assert.equal(mine().step, "preview");
});
