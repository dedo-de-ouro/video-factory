import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
// A computer with nothing installed and no keys.
const data = fs.mkdtempSync(path.join(os.tmpdir(), "factory-setup-"));
for (const k of ["PATH", "Path", "LOCALAPPDATA", "ProgramFiles", "ProgramFiles(x86)", "FACTORY_CHROME", "FACTORY_PYTHON", "OPENROUTER_API_KEY", "PEXELS_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY"]) delete process.env[k];
Object.assign(process.env, { FACTORY_DATA: data, PATH: data });
// Empty, and not absent, so that the keys in this computer's own .env stay out.
for (const k of ["OPENROUTER_API_KEY", "PEXELS_API_KEY"]) process.env[k] = "";
const { assertReady, checkSetup } = await import("../../core/setup.ts"), { prepareRequest } = await import("../../core/request.ts");
const { createApi } = await import("../../api/server.ts"), { listVideos } = await import("../../core/factory.ts"), { closeDatabase } = await import("../../core/database.ts");
after(() => { closeDatabase(); fs.rmSync(data, { recursive: true, force: true }); });
const request = { channel: "curiosities", topic: "Why ice floats" };

test("setup: says what is missing and how to get it", async () => {
  const c = await checkSetup(), of = (n: string) => c.find((x) => x.name === n)!;
  assert.match(of("FFmpeg").problem!, /Not found/); assert.ok(of("FFmpeg").link);
  assert.match(of("Claude Code").problem!, /Not found/); assert.ok(of("Claude Code").command);
  assert.equal(of("Factory files").problem, null);
});
test("setup: only asks for what the request uses", async () => {
  await assert.rejects(assertReady(prepareRequest(request)), (e: Error) => /Claude Code/.test(e.message) && /FFmpeg/.test(e.message) && !/OPENROUTER/.test(e.message));
  await assert.rejects(assertReady(prepareRequest({ ...request, scenes: "stock" })), /PEXELS_API_KEY/);
});
test("setup: a request that can't be finished isn't created", async () => {
  const s = createApi(); await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  try {
    const r = await fetch(`http://127.0.0.1:${(s.address() as { port: number }).port}/api/videos`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request) });
    assert.equal(r.status, 400); assert.match(((await r.json()) as { error: string }).error, /isn't ready/); assert.equal(listVideos().length, 0);
  } finally { s.closeAllConnections(); s.close(); }
});
test("voice: when the service keeps failing, the message is short and says what to do", async () => {
  const before = { p: process.env.FACTORY_PYTHON, w: process.env.FACTORY_WAIT_MS }; Object.assign(process.env, { FACTORY_PYTHON: process.execPath, FACTORY_WAIT_MS: "1" });
  try {
    const { edge } = await import("../../providers/edge.ts");
    await assert.rejects(edge.speak({ text: "Hi", language: "en-US", voice: "x", speed: "+0%", output: "unused.mp3" }), (e: Error) => /after 3 tries/.test(e.message) && /try again/.test(e.message) && e.message.length < 400);
  } finally { for (const [k, v] of [["FACTORY_PYTHON", before.p], ["FACTORY_WAIT_MS", before.w]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
});
