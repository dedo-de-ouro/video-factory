import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
const data = fs.mkdtempSync(path.join(os.tmpdir(), "factory desktop & é-"));
process.env.FACTORY_DATA = data;
const { alreadyOpen, createShortcut } = await import("../../core/desktop.ts"), { createApi } = await import("../../api/server.ts"), { closeDatabase } = await import("../../core/database.ts");
after(() => { closeDatabase(); fs.rmSync(data, { recursive: true, force: true }); });
const listen = (s: http.Server) => new Promise<number>((r) => s.listen(0, "127.0.0.1", () => r((s.address() as AddressInfo).port)));

test("open: tells the factory from another program and from a free port", async () => {
  const factory = createApi(), other = http.createServer((_, res) => res.end("<title>Something else</title>")), a = await listen(factory), b = await listen(other);
  try { assert.equal(await alreadyOpen(a), true); assert.equal(await alreadyOpen(b), false); }
  finally { for (const s of [factory, other]) { s.closeAllConnections(); s.close(); } }
  assert.equal(await alreadyOpen(b), false);
});
test("shortcut: is created on Windows, even in a folder with spaces and symbols", async () => {
  if (process.platform !== "win32") return void await assert.rejects(createShortcut(data), /only for Windows/);
  const file = await createShortcut(data);
  assert.equal(file, path.join(data, "Video Factory.lnk")); assert.ok(fs.statSync(file).size > 0);
});
