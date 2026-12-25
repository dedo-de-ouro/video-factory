import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, beforeEach, test } from "node:test";
const data = fs.mkdtempSync(path.join(os.tmpdir(), "factory-progress-"));
process.env.FACTORY_DATA = data;
const { estimate, planNow, planUsedBy, progressOf, recordPlan, recordRun, setPart, workedOn } = await import("../../core/progress.ts");
const { create, getVideo, listVideos } = await import("../../core/factory.ts"), { prepareRequest } = await import("../../core/request.ts"), { closeDatabase, run } = await import("../../core/database.ts");
const { readStream } = await import("../../providers/agents.ts"), { parseScene } = await import("../../composition/scene.ts");
after(() => { closeDatabase(); fs.rmSync(data, { recursive: true, force: true }); });
const p = prepareRequest({ channel: "curiosities", topic: "Why ice floats", duration: 63, platforms: ["tiktok"] }), names = ["script", "translation", "voice", "scenes", "preview", "generate", "score", "files"], T0 = Date.parse("2026-01-01T12:00:00Z");
/** Steps up to the given one are done; that one has the given state. */
const at = (step: string, state: string) => { const i = names.indexOf(step); return names.map((s, k) => ({ step: s, state: k < i ? "done" : k === i ? state : "pending", changed: new Date(T0).toISOString() })); };
beforeEach(() => setPart("x"));

test("progress: goes up with each step and only reaches 100 when everything is done", () => {
  const l = names.map((s) => progressOf("x", p, at(s, "running"), true, T0).percent);
  assert.equal(l[0], 0); assert.deepEqual(l, [...l].sort((a, b) => a - b));
  assert.equal(progressOf("x", p, at("files", "running"), true, T0 + 9e6).percent, 99);
  assert.deepEqual((({ percent, left }) => [percent, left])(progressOf("x", p, names.map((step) => ({ step, state: "done", changed: null })), false)), [100, 0]);
});
test("progress: the scenes that are ready count more than the clock", () => {
  const see = (done: number, minutes: number) => { setPart("x", { done, made: done, total: 7 }); return progressOf("x", p, at("scenes", "running"), true, T0 + minutes * 60_000); };
  assert.ok(see(5, 1).percent > see(1, 1).percent); assert.ok(see(5, 1).left < see(1, 1).left);
  const late = see(1, 90); assert.ok(late.percent < 75, "late with one scene ready isn't almost done"); assert.ok(late.left > 60);
});
test("progress: says how long until the next stop for the person", () => {
  const a = progressOf("x", p, at("scenes", "running"), true, T0); assert.equal(a.stops, true); assert.ok(a.next < a.left);
  const b = progressOf("x", { ...p, approve: [] }, at("scenes", "running"), true, T0); assert.equal(b.stops, false); assert.equal(b.next, b.left);
});
test("time: learns from whole steps, not from failures or a single redone scene", () => {
  const id = create({ channel: "curiosities", topic: "Why ice floats", duration: 63, platforms: ["tiktok"] }), before = estimate(p).seconds.scenes; assert.equal(estimate(p).learned, false);
  setPart(id, { done: 7, made: 1, total: 7 }); recordRun(id, p, "scenes", 100, true); recordRun(id, p, "scenes", 5, false);
  assert.equal(estimate(p).seconds.scenes, before);
  setPart(id, { done: 7, made: 7, total: 7 }); recordRun(id, p, "scenes", 700, true);
  assert.equal(Math.round(estimate(p).seconds.scenes), 700); assert.equal(estimate(p).learned, true);
  assert.equal(estimate({ ...p, scenes: "image" }).learned, false, "another way of making scenes has its own pace");
  assert.equal(workedOn(id).scenes, 805); setPart(id);
});
test("plan: keeps the last use, resets when the window renews, and adds up what a video used", async () => {
  assert.equal(planNow(), null);
  const now = Date.now() / 1000, plan = (f: number, w: number, r = now + 3600) => ({ five: { used: f, resets: r }, week: { used: w, resets: now + 86400 } }), [{ id }] = listVideos();
  recordPlan(id, plan(.2, .04)); recordPlan(id, plan(.26, .05)); recordPlan(null, plan(.5, .06)); recordPlan(id, plan(.3, .05)); recordPlan(id, plan(.01, .05, now + 9000));
  const u = planUsedBy(id)!; assert.ok(Math.abs(u.five - .1) < 1e-9); assert.ok(Math.abs(u.week - .01) < 1e-9);
  assert.equal(planNow()!.five!.used, .01); assert.equal(planNow((now + 9999) * 1000)!.five!.used, 0);
  run("INSERT INTO spending VALUES (?,?,?,?,?)", id, "scenes", "openrouter/a/b", .5, ""); run("INSERT INTO spending VALUES (?,?,?,?,?)", id, "scenes", "openrouter/a/b", .25, "");
  const v = await getVideo(id); assert.equal(v.costs[0].usd, .75); assert.equal(v.work.percent, 0); assert.ok(listVideos()[0].work);
});
test("plan: an older number that arrives late doesn't count twice", () => {
  const resets = Math.round(Date.now() / 1000) + 15_000, week = { used: .2, resets: resets + 86400 };
  for (const used of [.66, .66, .75, .66, .7, .66, .76, .66]) recordPlan("late", { five: { used, resets }, week });
  const u = planUsedBy("late")!; assert.ok(Math.abs(u.five - .1) < 1e-9); assert.equal(u.week, 0);
  assert.equal(planNow()!.five!.used, .76);
});
test("claude: reads the reply and the plan from the stream", () => {
  const event = { type: "rate_limit_event", rate_limit_info: { unifiedWindows: { five_hour: { utilization: .31, resetsAt: 10 }, seven_day: { utilization: .04, resetsAt: 20 } } } };
  const r = readStream(["not json", JSON.stringify(event), JSON.stringify({ type: "result", result: "ok", is_error: false })].join("\n"));
  assert.equal(r.reply?.result, "ok"); assert.deepEqual(r.plan, { five: { used: .31, resets: 10 }, week: { used: .04, resets: 20 } });
  assert.equal(readStream(JSON.stringify({ type: "result", result: "ok" })).plan, undefined); assert.equal(readStream("oops").reply, undefined);
});
test("scene: a selector HyperFrames refuses goes back to the AI", () => {
  const scene = (js: string) => `<style>.a{color:red}</style><div class="a"></div><script>Factory.scene((tl, api) => { ${js} });</script>`;
  assert.throws(() => parseScene(scene("const i = 1; api.root.querySelector(`.o${i}`);"), "s"), /querySelector/);
  assert.doesNotThrow(() => parseScene(scene("const i = 1; api.q(`.o${i}`); api.root.querySelector(`.a`);"), "s"));
});
