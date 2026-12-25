// The notice of what is being done now: only what is really at work, and when the next ones begin.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
const data = fs.mkdtempSync(path.join(os.tmpdir(), "factory-doing-")); Object.assign(process.env, { FACTORY_DATA: data, OPENROUTER_API_KEY: "test" });
const { doing } = await import("../../core/doing.ts"), { create } = await import("../../core/factory.ts"), { closeDatabase, run } = await import("../../core/database.ts"), { makeKit } = await import("../../core/kit.ts"), { providers } = await import("../../providers/index.ts");
after(() => { closeDatabase(); fs.rmSync(data, { recursive: true, force: true }); });
const m = "openrouter/x/y", request = { channel: "curiosities", scenes: "code", duration: 15, languages: ["en-US"], platforms: ["youtube"], approve: ["script"], limit_usd: 5, providers: { script: m, scenes: m, translation: m, review: m, voice: "edge" } };
// The parent of the tests is alive and isn't this process: the same as another window of the factory at work.
const work = (id: string, on: boolean) => run("UPDATE videos SET pid=? WHERE id=?", on ? process.ppid : null, id);
const did = (id: string, steps: string[]) => { for (const s of steps) run("INSERT OR REPLACE INTO steps (video, step, state, changed) VALUES (?,?,?,?)", id, s, "done", new Date().toISOString()); };

test("doing: quiet at first, and then the video at work and the ones in line, in order", () => {
  assert.deepEqual({ ...doing(), until: null }, { now: [], next: [], line: 0, ready: 0, paused: false, until: null });
  const [a, b, c] = ["Alpha", "Beta", "Gamma"].map((topic) => create({ ...request, topic })); for (const id of [a, b, c]) did(id, ["script", "translation", "voice"]);
  assert.equal(doing().ready, 3); assert.deepEqual(doing().now, []);
  work(a, true); run("UPDATE videos SET queued=1, place=2 WHERE id=?", b); run("UPDATE videos SET queued=1, place=1 WHERE id=?", c);
  const x = doing(); assert.deepEqual(x.now.map((d) => [d.kind, d.id, d.name, d.what]), [["video", a, "Alpha", "scenes"]]);
  assert.deepEqual(x.next.map((d) => d.name), ["Gamma", "Beta"]); assert.equal(x.line, 2); assert.equal(x.ready, 0);
  assert.ok(x.next[0].start! > 0 && x.next[1].start! > x.next[0].start!, "each one begins after the drawing of the one ahead");
  run("INSERT INTO settings VALUES ('queue_paused','1')"); assert.ok(doing().next.every((d) => d.start === null), "paused: nobody knows when");
  work(a, false); assert.deepEqual(doing().now, []);
});
test("doing: a post shows up only while its video is at work, and a kit while it is made", async () => {
  const id = create({ ...request, topic: "Delta" }); did(id, ["script", "translation", "voice", "scenes", "preview", "generate", "score", "files"]);
  run("INSERT INTO posts (video, platform, language, state, visibility, ai, timestamp) VALUES (?,?,?,?,?,?,?)", id, "youtube", "en-US", "sending", "private", 0, new Date().toISOString());
  assert.deepEqual(doing().now, [], "left behind by a factory that closed"); work(id, true);
  assert.deepEqual(doing().now.map((d) => [d.kind, d.name, d.what]), [["post", "Delta", "YouTube"]]); work(id, false);
  let free = () => {}; const wait = new Promise<void>((r) => { free = r; }); providers.text["claude-code"] = { isPaid: () => false, ready: () => null, generate: async () => { await wait; throw new Error("stop"); } };
  const kit = makeKit("curiosities", "en-US").catch(() => {}); assert.deepEqual(doing().now.map((d) => [d.kind, d.id]), [["kit", "curiosities"]]); free(); await kit; assert.deepEqual(doing().now, []);
});
